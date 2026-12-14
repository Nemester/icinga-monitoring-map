import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { TopoMap } from '@icinga-monitoring-map/shared';
import type { Services } from '../src/container.js';
import { sampleMap, testApp } from './helpers.js';

describe('API (mock mode, AUTH_MODE=none)', () => {
  let app: Express;
  let services: Services;

  beforeAll(async () => {
    ({ app, services } = await testApp());
  });
  afterAll(async () => services.db.close());

  it('GET /api/health reports mode and provider health', async () => {
    const r = await request(app).get('/api/health').expect(200);
    expect(r.body).toMatchObject({ status: 'ok', mode: 'mock', icinga: { ok: true } });
  });

  it('GET /api/config returns public UI config without credentials', async () => {
    const r = await request(app).get('/api/config').expect(200);
    expect(r.body).toEqual({
      mode: 'mock',
      pollIntervalSec: 15,
      staleAfterSec: 45,
      icingaWebUrl: null,
      canEdit: true,
      authMode: 'none',
    });
  });

  it('full CRUD with conflict detection', async () => {
    const created = await request(app).post('/api/maps').send({ name: 'New map', description: 'd' }).expect(201);
    const map = created.body as TopoMap;
    expect(created.headers.location).toBe(`/api/maps/${map.id}`);

    const list = await request(app).get('/api/maps').expect(200);
    expect(list.body.find((m: { id: string }) => m.id === map.id)).toMatchObject({
      nodeCount: 0,
      worstState: 'unbound',
    });

    const s = sampleMap();
    const put = await request(app)
      .put(`/api/maps/${map.id}`)
      .send({ ...map, nodes: s.nodes, edges: s.edges })
      .expect(200);
    expect(put.body.nodes).toHaveLength(3);

    // Second tab saves with the stale updatedAt → 409.
    const conflict = await request(app)
      .put(`/api/maps/${map.id}`)
      .send({ ...map, name: 'x' })
      .expect(409);
    expect(conflict.body.error.code).toBe('conflict');

    const got = await request(app).get(`/api/maps/${map.id}`).expect(200);
    expect(got.body.nodes).toHaveLength(3);

    await request(app).delete(`/api/maps/${map.id}`).expect(204);
    await request(app).get(`/api/maps/${map.id}`).expect(404);
  });

  it('imports via POST with a full map, exports as attachment', async () => {
    const imp = await request(app)
      .post('/api/maps')
      .send(sampleMap({ name: 'Imported Map!' }))
      .expect(201);
    expect(imp.body.nodes).toHaveLength(3);
    const exp = await request(app).get(`/api/maps/${imp.body.id}/export`).expect(200);
    expect(exp.headers['content-disposition']).toBe('attachment; filename="imported-map.json"');
    const parsed = JSON.parse(exp.text) as TopoMap;
    expect(parsed.id).toBe(imp.body.id);
    // Re-import of the export works (new ids).
    const again = await request(app).post('/api/maps').send(parsed).expect(201);
    expect(again.body.id).not.toBe(parsed.id);
  });

  it('rejects unknown schemaVersion on import with a clear error', async () => {
    const r = await request(app)
      .post('/api/maps')
      .send({ ...sampleMap(), schemaVersion: 2 })
      .expect(400);
    expect(r.body.error.message).toMatch(/unsupported schemaVersion/);
  });

  it('rejects invalid bodies, non-UUID ids, malformed JSON', async () => {
    await request(app).post('/api/maps').send({ name: '' }).expect(400);
    const r = await request(app).get('/api/maps/123').expect(400);
    expect(r.body.error.code).toBe('validation_error');
    await request(app).post('/api/maps').set('content-type', 'application/json').send('{"name":').expect(400);
    await request(app).get('/api/nope').expect(404);
  });

  it('limits request bodies to 2 MB', async () => {
    const big = { name: 'x', description: 'y'.repeat(2.5 * 1024 * 1024) };
    const r = await request(app).post('/api/maps').send(big).expect(413);
    expect(r.body.error.code).toBe('payload_too_large');
  });

  it('duplicates a map', async () => {
    const imp = await request(app)
      .post('/api/maps')
      .send(sampleMap({ name: 'Orig' }))
      .expect(201);
    const dup = await request(app).post(`/api/maps/${imp.body.id}/duplicate`).expect(201);
    expect(dup.body.name).toBe('Orig (copy)');
  });

  it('host and service lookup, max 50 results', async () => {
    const hosts = await request(app).get('/api/icinga/hosts?q=BACK').expect(200);
    expect(hosts.body.map((h: { name: string }) => h.name)).toEqual(['backend01', 'backend02']);
    const services = await request(app).get('/api/icinga/services?host=backend01&q=conn').expect(200);
    expect(services.body.map((s: { name: string }) => s.name).sort()).toEqual(['db-connection', 'redis-connection']);
    await request(app).get('/api/icinga/services').expect(400);
    const all = await request(app).get('/api/icinga/hosts').expect(200);
    expect(all.body.length).toBeLessThanOrEqual(50);
  });

  it('status snapshot + mock state forcing (acceptance: backend01!db-connection critical)', async () => {
    const imp = await request(app).post('/api/maps').send(sampleMap()).expect(201);
    const before = await request(app).get(`/api/maps/${imp.body.id}/status`).expect(200);
    expect(before.body.meta).toMatchObject({ stale: false });
    expect(before.body.statuses['db01!disk'].state).toBeDefined();

    await request(app)
      .post('/api/mock/state')
      .send({ key: 'backend01!db-connection', state: 'critical', output: 'Connection refused' })
      .expect(200);
    const after = await request(app)
      .post('/api/status/query')
      .send({ bindings: [{ kind: 'service', host: 'backend01', service: 'db-connection' }] })
      .expect(200);
    expect(after.body.statuses['backend01!db-connection']).toMatchObject({
      state: 'critical',
      output: 'Connection refused',
    });

    await request(app).post('/api/mock/state').send({ key: 'nope!x', state: 'critical' }).expect(404);
    await request(app).post('/api/mock/state').send({ key: 'db01', state: 'warning' }).expect(400);
  });

  it('streams SSE: snapshot first', async () => {
    const imp = await request(app).post('/api/maps').send(sampleMap()).expect(201);
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/maps/${imp.body.id}/status/stream`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    let text = '';
    while (!text.includes('event: snapshot')) text += new TextDecoder().decode((await reader.read()).value);
    ctrl.abort();
    await new Promise<void>((r) => server.close(() => r()));
    expect(text).toContain('event: snapshot');
  });
});

describe('mock route only exists in mock mode', () => {
  it('returns 404 for /api/mock/state in real mode', async () => {
    const { app, services } = await testApp({
      ICINGA_URL: 'https://127.0.0.1:1',
      ICINGA_USER: 'u',
      ICINGA_PASSWORD: 'p',
    });
    await request(app).post('/api/mock/state').send({ key: 'a', state: 'ok' }).expect(404);
    await services.real?.close();
    await services.db.close();
  });
});
