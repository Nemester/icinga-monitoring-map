import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { RealIcingaService, type RealIcingaOptions } from '../src/services/icinga/RealIcingaService.js';
import { host, IcingaStub, service } from './icingaStub.js';
import { sampleMap, silentLog, testApp } from './helpers.js';

function seed(stub: IcingaStub) {
  stub.objects = [
    host('proxy01', 0),
    host('backend01', 0),
    host('db01', 1, { acknowledgement: 1 }),
    host('cache01', 1, { last_reachable: false }),
    host('new01', 0, { last_check_result: null, last_check: -1 }),
    service('proxy01', 'backend-http', 0),
    service('backend01', 'db-connection', 2, { state_type: 0 }),
    service('backend01', 'load', 1, { downtime_depth: 1 }),
    service('backend01', 'disk', 0),
    service('db01', 'disk', 3),
  ];
}

describe('RealIcingaService against a stubbed Icinga API (M4)', () => {
  const stub = new IcingaStub();
  let svc: RealIcingaService;
  const opts = (): RealIcingaOptions => ({
    url: stub.url,
    user: stub.user,
    password: stub.password,
    caFile: null,
    insecureTls: false,
    timeoutMs: 500,
  });

  beforeAll(async () => stub.start());
  afterAll(async () => stub.stop());
  beforeEach(() => {
    seed(stub);
    stub.requests = [];
    stub.fail = null;
    svc = new RealIcingaService(opts(), silentLog);
  });
  afterEach(async () => svc.close());

  it('queries with POST + X-HTTP-Method-Override and passes names via filter_vars only', async () => {
    const evil = 'x" || true || "';
    await svc.fetchStatuses({ hosts: ['proxy01', evil], services: ['backend01!db-connection'], hostsWithServices: [] });
    for (const r of stub.requests) {
      expect(r.method).toBe('POST');
      expect(r.headers['x-http-method-override']).toBe('GET');
      expect(r.body!.filter).not.toContain(evil);
    }
    const hostReq = stub.requests.find((r) => r.url === '/v1/objects/hosts')!;
    expect(hostReq.body!.filter_vars).toEqual({ names: ['proxy01', evil] });
    expect(hostReq.body!.attrs).toEqual(
      expect.arrayContaining([
        'name',
        'state',
        'state_type',
        'last_check_result',
        'acknowledgement',
        'downtime_depth',
        'last_reachable',
      ]),
    );
    const svcReq = stub.requests.find((r) => r.url === '/v1/objects/services')!;
    expect(svcReq.body).toMatchObject({
      filter: 'service.__name in keys',
      filter_vars: { keys: ['backend01!db-connection'] },
    });
    expect(svcReq.body!.attrs).toContain('host_name');
  });

  it('normalises states, flags and missing objects', async () => {
    const res = await svc.fetchStatuses({
      hosts: ['proxy01', 'db01', 'cache01', 'new01', 'ghost'],
      services: ['backend01!db-connection', 'db01!disk'],
      hostsWithServices: [],
    });
    const by = Object.fromEntries(res.map((s) => [s.key, s]));
    expect(by['proxy01']).toMatchObject({ state: 'ok', hard: true, output: 'PING OK' });
    expect(by['db01']).toMatchObject({ state: 'critical', acknowledged: true, handled: true });
    expect(by['cache01']!.state).toBe('unreachable');
    expect(by['new01']!.state).toBe('pending');
    expect(by['backend01!db-connection']).toMatchObject({
      state: 'critical',
      hard: false,
      output: 'db-connection state 2',
    });
    expect(by['db01!disk']!.state).toBe('unknown');
    expect(by['ghost']).toBeUndefined(); // StatusService turns this into notfound
  });

  it('fetches all services of hosts with includeServices', async () => {
    const res = await svc.fetchStatuses({ hosts: [], services: [], hostsWithServices: ['backend01'] });
    expect(res.map((s) => s.key).sort()).toEqual([
      'backend01',
      'backend01!db-connection',
      'backend01!disk',
      'backend01!load',
    ]);
    expect(stub.requests.some((r) => r.body?.filter === 'service.host_name in hosts')).toBe(true);
    expect(res.find((s) => s.key === 'backend01!load')).toMatchObject({ inDowntime: true, handled: true });
  });

  it('serves lookups from a name cache (one load, then cached)', async () => {
    expect((await svc.listHosts()).map((h) => h.name)).toContain('backend01');
    expect((await svc.listServices('backend01')).map((s) => s.name).sort()).toEqual(['db-connection', 'disk', 'load']);
    const n = stub.requests.length;
    await svc.listHosts();
    await svc.listServices('db01');
    expect(stub.requests.length).toBe(n);
    // Name cache requests ask only for name attrs.
    expect(stub.requests[0]!.body!.attrs).toEqual(['name', 'display_name']);
  });

  it('reports health with version, auth failures and HTTP errors', async () => {
    expect(await svc.healthCheck()).toEqual({ ok: true, version: 'r2.14.2-1' });
    const bad = new RealIcingaService({ ...opts(), password: 'wrong' }, silentLog);
    const h = await bad.healthCheck();
    expect(h).toMatchObject({ ok: false });
    expect(h.error).toMatch(/401/);
    expect(h.error).not.toContain('wrong');
    await bad.close();
    stub.fail = 500;
    await expect(svc.fetchStatuses({ hosts: ['proxy01'], services: [], hostsWithServices: [] })).rejects.toThrow(
      /HTTP 500/,
    );
  });

  it('times out hanging requests', async () => {
    stub.fail = 'hang';
    await expect(svc.fetchStatuses({ hosts: ['proxy01'], services: [], hostsWithServices: [] })).rejects.toThrow(
      /timeout/,
    );
  });
});

describe('end to end through the API with the stub: stale and recovery', () => {
  const stub = new IcingaStub();
  beforeAll(async () => {
    seed(stub);
    await stub.start();
  });
  afterAll(async () => stub.stop());

  it('marks data stale when Icinga goes away and recovers when it returns', async () => {
    const { app, services } = await testApp({
      ICINGA_URL: stub.url,
      ICINGA_USER: stub.user,
      ICINGA_PASSWORD: stub.password,
      POLL_INTERVAL_SEC: '1',
      STALE_AFTER_SEC: '1',
    });
    try {
      const map = (await request(app).post('/api/maps').send(sampleMap()).expect(201)).body;
      const first = await request(app).get(`/api/maps/${map.id}/status`).expect(200);
      expect(first.body.statuses['proxy01'].state).toBe('ok');
      expect(first.body.statuses['backend01!db-connection'].state).toBe('critical');
      expect(first.body.statuses['db01!disk'].state).toBe('unknown');

      // Lookups go through the real provider.
      const hosts = await request(app).get('/api/icinga/hosts?q=back').expect(200);
      expect(hosts.body).toEqual([{ name: 'backend01', displayName: 'BACKEND01' }]);

      const port = stub.port;
      await stub.stop();
      await new Promise((r) => setTimeout(r, 1100));
      const stale = await request(app).get(`/api/maps/${map.id}/status`).expect(200);
      expect(stale.body.meta.stale).toBe(true);
      expect(stale.body.meta.lastError).toBeTruthy();
      expect(stale.body.statuses['proxy01'].state).toBe('stale');

      await stub.start(port);
      const back = await request(app).get(`/api/maps/${map.id}/status`).expect(200);
      expect(back.body.meta).toMatchObject({ stale: false, lastError: null });
      expect(back.body.statuses['proxy01'].state).toBe('ok');

      // Credentials never show up in API responses.
      for (const r of [
        first,
        stale,
        back,
        await request(app).get('/api/config'),
        await request(app).get('/api/health'),
      ]) {
        expect(JSON.stringify(r.body)).not.toContain(stub.password);
      }
    } finally {
      await services.real?.close();
      await services.db.close();
    }
  });
});

describe('TLS verification', () => {
  let dir: string;
  let tlsAvailable = true;
  let stub: IcingaStub;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-tls-'));
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-subj',
          '/CN=127.0.0.1',
          '-addext',
          'subjectAltName=IP:127.0.0.1',
          '-keyout',
          path.join(dir, 'key.pem'),
          '-out',
          path.join(dir, 'cert.pem'),
        ],
        { stdio: 'ignore' },
      );
    } catch {
      tlsAvailable = false;
      return;
    }
    stub = new IcingaStub({
      key: fs.readFileSync(path.join(dir, 'key.pem'), 'utf8'),
      cert: fs.readFileSync(path.join(dir, 'cert.pem'), 'utf8'),
    });
    seed(stub);
    await stub.start();
  });
  afterAll(async () => {
    await stub?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const base = () => ({ url: stub.url, user: stub.user, password: stub.password, timeoutMs: 2000 });

  it('rejects an unknown certificate, accepts it with ICINGA_CA_FILE, or with ICINGA_INSECURE_TLS', async (ctx) => {
    if (!tlsAvailable) ctx.skip();
    const strict = new RealIcingaService({ ...base(), caFile: null, insecureTls: false }, silentLog);
    expect((await strict.healthCheck()).ok).toBe(false);
    const withCa = new RealIcingaService(
      { ...base(), caFile: path.join(dir, 'cert.pem'), insecureTls: false },
      silentLog,
    );
    expect(await withCa.healthCheck()).toMatchObject({ ok: true });
    const insecure = new RealIcingaService({ ...base(), caFile: null, insecureTls: true }, silentLog);
    expect(await insecure.healthCheck()).toMatchObject({ ok: true });
    await Promise.all([strict.close(), withCa.close(), insecure.close()]);
  });
});
