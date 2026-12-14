import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { pino } from 'pino';
import type { Express } from 'express';
import { buildServices, type Services } from '../src/container.js';
import { createApp } from '../src/app.js';
import { host, IcingaStub, service } from './icingaStub.js';
import { sampleMap, testApp, testConfig } from './helpers.js';

const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const EDITOR = basic('ed', 'ed-pass');
const VIEWER = basic('vi', 'vi-pass');

describe('AUTH_MODE=basic with editor and viewer roles', () => {
  let app: Express;
  let services: Services;
  let mapId: string;

  beforeAll(async () => {
    ({ app, services } = await testApp({
      AUTH_MODE: 'basic',
      EDITOR_USER: 'ed',
      EDITOR_PASSWORD: 'ed-pass',
      VIEWER_USER: 'vi',
      VIEWER_PASSWORD: 'vi-pass',
    }));
    mapId = (await request(app).post('/api/maps').set('Authorization', EDITOR).send(sampleMap()).expect(201)).body.id;
  });
  afterAll(async () => services.db.close());

  it('keeps /api/health public', async () => {
    await request(app).get('/api/health').expect(200);
  });

  it('asks for credentials (401 + WWW-Authenticate) without or with wrong ones', async () => {
    const r = await request(app).get('/api/maps').expect(401);
    expect(r.headers['www-authenticate']).toMatch(/^Basic realm=/);
    expect(r.body.error.code).toBe('unauthorized');
    await request(app).get('/api/maps').set('Authorization', basic('ed', 'nope')).expect(401);
    await request(app).get('/api/maps').set('Authorization', 'Bearer x').expect(401);
  });

  it('answers unknown API endpoints with a JSON 404', async () => {
    const r = await request(app).get('/api/nope').set('Authorization', VIEWER).expect(404);
    expect(r.body.error).toEqual({ code: 'not_found', message: 'Unknown API endpoint' });
  });

  it('lets viewers read maps, status and the SSE stream', async () => {
    await request(app).get('/api/maps').set('Authorization', VIEWER).expect(200);
    await request(app).get(`/api/maps/${mapId}`).set('Authorization', VIEWER).expect(200);
    await request(app).get(`/api/maps/${mapId}/status`).set('Authorization', VIEWER).expect(200);
    await request(app).get(`/api/maps/${mapId}/export`).set('Authorization', VIEWER).expect(200);
    const cfg = await request(app).get('/api/config').set('Authorization', VIEWER).expect(200);
    expect(cfg.body.canEdit).toBe(false);
    const ed = await request(app).get('/api/config').set('Authorization', EDITOR).expect(200);
    expect(ed.body.canEdit).toBe(true);
  });

  it('returns 403 to viewers on every editor endpoint', async () => {
    const map = (await request(app).get(`/api/maps/${mapId}`).set('Authorization', VIEWER)).body;
    const calls = [
      request(app).post('/api/maps').send({ name: 'x' }),
      request(app).put(`/api/maps/${mapId}`).send(map),
      request(app).delete(`/api/maps/${mapId}`),
      request(app).post(`/api/maps/${mapId}/duplicate`),
      request(app).get('/api/icinga/hosts?q=a'),
      request(app).get('/api/icinga/services?host=a'),
      request(app).post('/api/status/query').send({ bindings: [] }),
      request(app).post('/api/mock/state').send({ key: 'db01', state: 'ok' }),
    ];
    for (const [i, c] of calls.entries()) {
      const r = await c.set('Authorization', VIEWER);
      expect(r.status, `editor call #${i}`).toBe(403);
      expect(r.body.error.code, `editor call #${i}`).toBe('forbidden');
    }
    // Nothing changed.
    await request(app).get(`/api/maps/${mapId}`).set('Authorization', EDITOR).expect(200);
  });

  it('allows the editor everything', async () => {
    await request(app).get('/api/icinga/hosts?q=a').set('Authorization', EDITOR).expect(200);
    await request(app).post(`/api/maps/${mapId}/duplicate`).set('Authorization', EDITOR).expect(201);
  });

  it('sets security headers (helmet)', async () => {
    const r = await request(app).get('/api/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['x-powered-by']).toBeUndefined();
    // HTTPS defaults to true: behind a TLS proxy the browser upgrades and pins HTTPS.
    expect(r.headers['content-security-policy']).toContain('upgrade-insecure-requests');
    expect(r.headers['strict-transport-security']).toBeDefined();
  });

  it('works over plain HTTP with HTTPS=false: no upgrade-insecure-requests, no HSTS', async () => {
    const { app: httpApp } = await testApp({ HTTPS: 'false' });
    const r = await request(httpApp).get('/api/health');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(r.headers['strict-transport-security']).toBeUndefined();
  });
});

describe('credentials never appear in logs or API responses', () => {
  const stub = new IcingaStub();
  stub.password = 'S3cr3t-Icinga-Pass';
  stub.objects = [host('h1', 0), service('h1', 's1', 0)];
  beforeAll(async () => stub.start());
  afterAll(async () => stub.stop());

  it('with debug logging, failing and succeeding Icinga calls, and basic auth', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const log = pino({ level: 'trace' }, sink);
    const config = testConfig({
      ICINGA_URL: stub.url,
      ICINGA_USER: stub.user,
      ICINGA_PASSWORD: stub.password,
      AUTH_MODE: 'basic',
      EDITOR_USER: 'ed',
      EDITOR_PASSWORD: 'Editor-Pass-123',
    });
    const services = await buildServices(config, log);
    const app = createApp({ config, log, controllers: services.controllers, webDist: '/nonexistent' });
    try {
      const auth = basic('ed', 'Editor-Pass-123');
      const bodies: string[] = [];
      const map = await request(app).post('/api/maps').set('Authorization', auth).send(sampleMap());
      bodies.push(JSON.stringify(map.body));
      for (const url of ['/api/health', '/api/config', `/api/maps/${map.body.id}/status`, '/api/icinga/hosts?q=h']) {
        bodies.push(JSON.stringify((await request(app).get(url).set('Authorization', auth)).body));
      }
      stub.fail = 401;
      bodies.push(JSON.stringify((await request(app).get('/api/health')).body));
      stub.fail = null;
      await request(app).get('/api/maps').set('Authorization', basic('ed', 'wrong-guess'));

      const all = bodies.join('\n') + lines.join('');
      expect(lines.length).toBeGreaterThan(3);
      for (const secret of [
        stub.password,
        'Editor-Pass-123',
        Buffer.from(`${stub.user}:${stub.password}`).toString('base64'),
      ]) {
        expect(all).not.toContain(secret);
      }
    } finally {
      await services.real?.close();
      await services.db.close();
    }
  });
});
