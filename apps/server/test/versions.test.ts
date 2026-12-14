import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import type { TopoMap } from '@icinga-monitoring-map/shared';
import { openDatabase, type Database } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { diffMaps } from '../src/services/mapDiff.js';
import { ConflictError, NotFoundError } from '../src/errors.js';
import type { Services } from '../src/container.js';
import { sampleMap, testApp } from './helpers.js';

describe('diffMaps (change summaries)', () => {
  const base = sampleMap() as TopoMap;

  it('describes renames, added/removed nodes, rebinds and moves', () => {
    const next: TopoMap = {
      ...base,
      name: 'New name',
      nodes: [
        { ...base.nodes[0]!, position: { x: 50, y: 0 } },
        { ...base.nodes[1]!, binding: { kind: 'host', host: 'backend02' } },
        { id: randomUUID(), kind: 'object', label: 'cache', position: { x: 0, y: 0 }, binding: { kind: 'none' } },
      ],
      edges: [{ ...base.edges[0]!, binding: { kind: 'none' } }],
    };
    const lines = diffMaps(base, next);
    expect(lines).toContain('Renamed "Sample" → "New name"');
    expect(lines).toContain('Added node "cache"');
    expect(lines).toContain('Removed node "db01"');
    expect(lines).toContain('Rebound "backend01": backend01!* → backend02');
    expect(lines).toContain('Rebound connection "proxy01" → "backend01": proxy01!backend-http → none');
    expect(lines).toContain('Removed connection "backend01" → "db01"');
    expect(lines).toContain('Moved or resized 1 element');
  });

  it('ignores viewport-only changes and caps long summaries', () => {
    expect(diffMaps(base, { ...base, viewport: { x: 1, y: 2, zoom: 3 } })).toEqual([]);
    const many: TopoMap = {
      ...base,
      nodes: Array.from({ length: 30 }, (_, i) => ({
        id: randomUUID(),
        kind: 'object' as const,
        label: `n${i}`,
        position: { x: 0, y: 0 },
        binding: { kind: 'none' as const },
      })),
      edges: [],
    };
    const lines = diffMaps(base, many);
    expect(lines).toHaveLength(12);
    expect(lines.at(-1)).toMatch(/^… and \d+ more changes$/);
  });
});

describe('MapService version history', () => {
  let db: Database;
  let maps: MapService;

  beforeEach(async () => {
    db = await openDatabase(':memory:');
    maps = new MapService(db.sequelize, db.models, { versionLimit: 5 });
  });
  afterEach(async () => db.close());

  it('records create, saves with author and summary, newest first', async () => {
    const m = await maps.create({ name: 'A' }, 'alice');
    const s = sampleMap();
    const v2 = await maps.update(m.id, { ...m, nodes: s.nodes, edges: s.edges }, 'bob');
    await maps.update(m.id, { ...v2, name: 'B' }, null);

    const list = await maps.listVersions(m.id);
    expect(list.map((v) => [v.version, v.action, v.author])).toEqual([
      [3, 'save', null],
      [2, 'save', 'bob'],
      [1, 'create', 'alice'],
    ]);
    expect(list[0]!.summary).toEqual(['Renamed "A" → "B"']);
    expect(list[1]!.summary).toContain('Added node "proxy01"');
    expect(list[1]).toMatchObject({ nodeCount: 3, edgeCount: 2 });
    expect('snapshot' in list[0]!).toBe(false);

    const v = await maps.getVersion(m.id, 2);
    expect(v.snapshot.name).toBe('A');
    expect(v.snapshot.nodes).toHaveLength(3);
  });

  it('does not create a version when only the viewport changed', async () => {
    const m = await maps.importMap(sampleMap());
    await maps.update(m.id, { ...m, viewport: { x: 10, y: 10, zoom: 2 } });
    expect(await maps.listVersions(m.id)).toHaveLength(1);
  });

  it('restores an old version as a new version (undoable), with conflict check', async () => {
    const m = await maps.importMap(sampleMap(), { author: 'alice' });
    const broken = await maps.update(m.id, { ...m, name: 'Oops', nodes: [], edges: [] }, 'bob');

    await expect(maps.restoreVersion(m.id, 1, m.updatedAt, 'carol')).rejects.toBeInstanceOf(ConflictError);

    const restored = await maps.restoreVersion(m.id, 1, broken.updatedAt, 'carol');
    expect(restored.name).toBe('Sample');
    expect(restored.nodes.map((n) => n.id)).toEqual(m.nodes.map((n) => n.id));
    expect(restored.edges).toHaveLength(2);

    const [latest] = await maps.listVersions(m.id);
    expect(latest).toMatchObject({ version: 3, action: 'restore', author: 'carol' });
    expect(latest!.summary[0]).toBe('Restored version 1');
    expect(latest!.summary).toContain('Renamed "Oops" → "Sample"');

    // The restore can itself be undone.
    const again = await maps.restoreVersion(m.id, 2, restored.updatedAt, 'carol');
    expect(again.name).toBe('Oops');
  });

  it('keeps at most versionLimit versions', async () => {
    let m = await maps.create({ name: 'v0' });
    for (let i = 1; i <= 7; i++) m = await maps.update(m.id, { ...m, name: `v${i}` });
    const list = await maps.listVersions(m.id);
    expect(list.map((v) => v.version)).toEqual([8, 7, 6, 5, 4]);
    await expect(maps.getVersion(m.id, 1)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('adds a baseline for maps saved before version history existed', async () => {
    const m = await maps.importMap(sampleMap());
    await db.models.MapVersion.destroy({ where: {} }); // simulate a pre-existing map
    await maps.update(m.id, { ...m, name: 'Changed' }, 'alice');
    const list = await maps.listVersions(m.id);
    expect(list.map((v) => v.action)).toEqual(['save', 'baseline']);
    expect((await maps.getVersion(m.id, 1)).snapshot.name).toBe('Sample');
  });

  it('records duplicates and deletes versions with the map', async () => {
    const m = await maps.importMap(sampleMap());
    const copy = await maps.duplicate(m.id, 'dave');
    expect((await maps.listVersions(copy.id))[0]).toMatchObject({
      action: 'duplicate',
      author: 'dave',
      summary: ['Duplicated from "Sample"'],
    });
    await maps.delete(m.id);
    expect(await db.models.MapVersion.count({ where: { mapId: m.id } })).toBe(0);
  });
});

describe('version history API', () => {
  const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
  const EDITOR = basic('alice', 'pw-alice-1');
  const VIEWER = basic('wall', 'pw-wall-1');
  let app: Express;
  let services: Services;

  beforeAll(async () => {
    ({ app, services } = await testApp({
      AUTH_MODE: 'basic',
      EDITOR_USER: 'alice',
      EDITOR_PASSWORD: 'pw-alice-1',
      VIEWER_USER: 'wall',
      VIEWER_PASSWORD: 'pw-wall-1',
    }));
  });
  afterAll(async () => services.db.close());

  it('lists, reads and restores versions; authors come from the login; viewers cannot restore', async () => {
    const created = (await request(app).post('/api/maps').set('Authorization', EDITOR).send(sampleMap()).expect(201))
      .body as TopoMap;
    const saved = (
      await request(app)
        .put(`/api/maps/${created.id}`)
        .set('Authorization', EDITOR)
        .send({ ...created, name: 'Renamed' })
        .expect(200)
    ).body as TopoMap;

    const list = await request(app).get(`/api/maps/${created.id}/versions`).set('Authorization', VIEWER).expect(200);
    expect(list.body.map((v: { version: number; author: string }) => [v.version, v.author])).toEqual([
      [2, 'alice'],
      [1, 'alice'],
    ]);
    const v1 = await request(app).get(`/api/maps/${created.id}/versions/1`).set('Authorization', VIEWER).expect(200);
    expect(v1.body.snapshot.name).toBe('Sample');
    await request(app).get(`/api/maps/${created.id}/versions/99`).set('Authorization', VIEWER).expect(404);
    await request(app).get(`/api/maps/${created.id}/versions/abc`).set('Authorization', VIEWER).expect(400);

    await request(app)
      .post(`/api/maps/${created.id}/versions/1/restore`)
      .set('Authorization', VIEWER)
      .send({ updatedAt: saved.updatedAt })
      .expect(403);
    await request(app)
      .post(`/api/maps/${created.id}/versions/1/restore`)
      .set('Authorization', EDITOR)
      .send({ updatedAt: created.updatedAt })
      .expect(409);
    const restored = await request(app)
      .post(`/api/maps/${created.id}/versions/1/restore`)
      .set('Authorization', EDITOR)
      .send({ updatedAt: saved.updatedAt })
      .expect(200);
    expect(restored.body.name).toBe('Sample');
  });
});

describe('author from a reverse-proxy header (AUTH_MODE=none + AUTH_USER_HEADER)', () => {
  it('records the header value, and nothing without the setting', async () => {
    const withHeader = await testApp({ AUTH_USER_HEADER: 'X-Forwarded-User' });
    const m = await request(withHeader.app)
      .post('/api/maps')
      .set('X-Forwarded-User', ' erin\t ')
      .send({ name: 'x' })
      .expect(201);
    const list = await request(withHeader.app).get(`/api/maps/${m.body.id}/versions`).expect(200);
    expect(list.body[0].author).toBe('erin');
    await withHeader.services.db.close();

    const without = await testApp();
    const m2 = await request(without.app).post('/api/maps').set('X-Forwarded-User', 'erin').send({ name: 'x' });
    const list2 = await request(without.app).get(`/api/maps/${m2.body.id}/versions`).expect(200);
    expect(list2.body[0].author).toBeNull();
    await without.services.db.close();
  });
});
