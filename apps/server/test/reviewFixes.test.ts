import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import {
  bindingKey,
  collectBindings,
  isCompleteBinding,
  mapImportSchema,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { openDatabase } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import type { Services } from '../src/container.js';
import { sampleMap, testApp } from './helpers.js';

/** Regression tests for the review of the core code (findings #1–#6). */

describe('#1 concurrent writes on a file database', () => {
  it('all overlapping saves, duplicates and imports succeed (no SQLITE_BUSY)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-concurrency-'));
    const db = await openDatabase(path.join(dir, 'db.sqlite'));
    try {
      const maps = new MapService(db.sequelize, db.models);
      const created = await Promise.all(
        Array.from({ length: 6 }, (_, i) => maps.importMap(sampleMap({ name: `m${i}` }))),
      );
      const results = await Promise.allSettled([
        ...created.map((m) => maps.update(m.id, { ...m, name: `${m.name}-saved` })),
        maps.duplicate(created[0]!.id),
        maps.importMap(sampleMap({ name: 'parallel import' })),
      ]);
      const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(failed.map((f) => String(f.reason))).toEqual([]);
      expect((await maps.list()).length).toBe(8);
    } finally {
      await db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('#2 incomplete bindings are treated as unbound', () => {
  it('bindingKey/collectBindings skip them', () => {
    const incomplete = [
      { kind: 'service' as const, host: '', service: '' },
      { kind: 'service' as const, host: 'web01', service: '' },
      { kind: 'host' as const, host: '', includeServices: true },
    ];
    for (const b of incomplete) {
      expect(isCompleteBinding(b)).toBe(false);
      expect(bindingKey(b)).toBeNull();
    }
    expect(collectBindings([...incomplete, { kind: 'host', host: 'ok' }])).toEqual({
      hosts: ['ok'],
      services: [],
      hostsWithServices: [],
    });
  });
});

describe('#3 groups cannot be nested', () => {
  const G = randomUUID();
  const H = randomUUID();
  const group = (id: string, parentId?: string) => ({
    id,
    kind: 'group' as const,
    label: 'g',
    position: { x: 0, y: 0 },
    size: { width: 100, height: 100 },
    binding: { kind: 'none' as const },
    ...(parentId ? { parentId } : {}),
  });

  it('rejects self-parented groups, group cycles and nested groups', () => {
    for (const nodes of [[group(G, G)], [group(G, H), group(H, G)], [group(G), group(H, G)]]) {
      const r = mapImportSchema.safeParse({ ...sampleMap(), nodes, edges: [] });
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain('cannot be inside another group');
    }
    expect(mapImportSchema.safeParse({ ...sampleMap(), nodes: [group(G)], edges: [] }).success).toBe(true);
  });
});

describe('API hardening (#5 cross-site writes, #6 stream for a missing map)', () => {
  let app: Express;
  let services: Services;
  let map: TopoMap;

  beforeAll(async () => {
    ({ app, services } = await testApp());
    map = (await request(app).post('/api/maps').send(sampleMap()).expect(201)).body;
  });
  afterAll(async () => services.db.close());

  it('#5 rejects state-changing requests from another origin (form-POST CSRF)', async () => {
    const dup = `/api/maps/${map.id}/duplicate`;
    const r = await request(app).post(dup).set('Origin', 'https://evil.example').expect(403);
    expect(r.body.error.code).toBe('cross_origin');
    await request(app).post(dup).set('Sec-Fetch-Site', 'cross-site').expect(403);
    await request(app).post(dup).set('Origin', 'null').expect(403);
    await request(app).delete(`/api/maps/${map.id}`).set('Origin', 'https://evil.example').expect(403);
    // Same origin (browser) and no Origin at all (curl, scripts) are fine.
    await request(app)
      .post(dup)
      .set('Host', 'icinga-monitoring-map.local')
      .set('Origin', 'http://icinga-monitoring-map.local')
      .expect(201);
    await request(app).post(dup).set('Sec-Fetch-Site', 'same-origin').expect(201);
    await request(app).post(dup).expect(201);
    // Reads are unaffected.
    await request(app).get('/api/maps').set('Origin', 'https://evil.example').expect(200);
  });

  it('#6 answers a stream request for a missing map with a plain 404 (EventSource stops)', async () => {
    const r = await request(app).get(`/api/maps/${randomUUID()}/status/stream`).expect(404);
    expect(r.headers['content-type']).toMatch(/application\/json/);
    expect(r.body.error.code).toBe('not_found');
  });

  it('#2 the status query still rejects incomplete bindings (the editor no longer sends them)', async () => {
    await request(app)
      .post('/api/status/query')
      .send({ bindings: [{ kind: 'service', host: 'web01', service: '' }] })
      .expect(400);
  });
});
