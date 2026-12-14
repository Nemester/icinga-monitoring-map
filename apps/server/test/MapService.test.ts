import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase, type Database } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { ConflictError, NotFoundError, ValidationError } from '../src/errors.js';
import { seedDemoMap } from '../src/seed.js';
import { sampleMap } from './helpers.js';

describe('MapService (in-memory SQLite)', () => {
  let db: Database;
  let maps: MapService;

  beforeEach(async () => {
    db = await openDatabase(':memory:');
    maps = new MapService(db.sequelize, db.models);
  });
  afterEach(async () => db.close());

  it('creates an empty map', async () => {
    const m = await maps.create({ name: 'Empty' });
    expect(m).toMatchObject({ name: 'Empty', schemaVersion: 1, nodes: [], edges: [] });
    expect(m.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await maps.get(m.id)).toEqual(m);
  });

  it('imports a map with new ids and round-trips nodes and edges', async () => {
    const input = sampleMap();
    const m = await maps.importMap(input);
    expect(m.nodes).toHaveLength(3);
    expect(m.edges).toHaveLength(2);
    expect(m.nodes.map((n) => n.id)).not.toContain(input.nodes[0]!.id);
    // Edges point at the new node ids.
    const ids = new Set(m.nodes.map((n) => n.id));
    for (const e of m.edges) expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    // Content preserved.
    expect(m.nodes[1]).toMatchObject({
      label: 'backend01',
      icon: 'server',
      binding: { kind: 'host', host: 'backend01', includeServices: true },
    });
    expect(m.edges[1]).toMatchObject({ label: 'MySQL :3306', style: 'dashed' });
    // Importing the same document twice works (no id collisions).
    await expect(maps.importMap(input)).resolves.toBeDefined();
  });

  it('saves with matching updatedAt and rejects stale updates', async () => {
    const m = await maps.importMap(sampleMap());
    const saved = await maps.update(m.id, { ...m, name: 'Renamed', nodes: m.nodes.slice(0, 1), edges: [] });
    expect(saved.name).toBe('Renamed');
    expect(saved.nodes).toHaveLength(1);
    expect(saved.updatedAt > m.updatedAt).toBe(true);

    // Second writer still holds the original updatedAt → conflict, nothing overwritten.
    await expect(maps.update(m.id, { ...m, name: 'Other' })).rejects.toBeInstanceOf(ConflictError);
    expect((await maps.get(m.id)).name).toBe('Renamed');
  });

  it('bumps updatedAt even when only nodes change', async () => {
    const m = await maps.importMap(sampleMap());
    const moved = { ...m, nodes: m.nodes.map((n) => ({ ...n, position: { x: n.position.x + 10, y: n.position.y } })) };
    const saved = await maps.update(m.id, moved);
    expect(saved.updatedAt).not.toBe(m.updatedAt);
    await expect(maps.update(m.id, moved)).rejects.toBeInstanceOf(ConflictError);
  });

  it('keeps groups before their children', async () => {
    const group = randomUUID();
    const child = randomUUID();
    const m = await maps.importMap(
      sampleMap({
        nodes: [
          {
            id: child,
            kind: 'object',
            label: 'c',
            position: { x: 1, y: 1 },
            parentId: group,
            binding: { kind: 'none' },
          },
          {
            id: group,
            kind: 'group',
            label: 'g',
            position: { x: 0, y: 0 },
            size: { width: 300, height: 200 },
            binding: { kind: 'none' },
          },
        ],
        edges: [],
      }),
    );
    expect(m.nodes[0]!.kind).toBe('group');
    expect(m.nodes[1]!.parentId).toBe(m.nodes[0]!.id);
    expect(m.nodes[0]!.size).toEqual({ width: 300, height: 200 });
  });

  it('duplicates with new ids and "(copy)" suffix', async () => {
    const m = await maps.importMap(sampleMap());
    const copy = await maps.duplicate(m.id);
    expect(copy.name).toBe('Sample (copy)');
    expect(copy.id).not.toBe(m.id);
    expect(copy.nodes.map((n) => n.id)).not.toContain(m.nodes[0]!.id);
    expect(copy.nodes.map((n) => n.label)).toEqual(m.nodes.map((n) => n.label));
  });

  it('deletes a map and cascades to nodes and edges', async () => {
    const m = await maps.importMap(sampleMap());
    await maps.delete(m.id);
    await expect(maps.get(m.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await db.models.MapNode.count()).toBe(0);
    expect(await db.models.MapEdge.count()).toBe(0);
    await expect(maps.delete(m.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('lists summaries with node counts', async () => {
    await maps.importMap(sampleMap({ name: 'B' }));
    await maps.create({ name: 'A' });
    const list = await maps.list();
    expect(list.map((m) => [m.name, m.nodeCount])).toEqual([
      ['A', 0],
      ['B', 3],
    ]);
  });

  it('rejects node ids already used by another map', async () => {
    const a = await maps.importMap(sampleMap());
    const b = await maps.create({ name: 'B' });
    await expect(maps.update(b.id, { ...b, nodes: [a.nodes[0]!] })).rejects.toBeInstanceOf(ValidationError);
  });

  it('seeds the demo maps only into an empty database', async () => {
    expect(await seedDemoMap(maps)).toBe(true);
    expect(await seedDemoMap(maps)).toBe(false);
    const list = await maps.list();
    expect(list.map((m) => m.name)).toEqual(['Demo data tier', 'Demo web application']);
    const full = await maps.get(list.find((m) => m.name === 'Demo web application')!.id);
    expect(full.edges.filter((e) => e.binding.kind === 'service').length).toBeGreaterThanOrEqual(4);
  });

  it('links the two demo maps both ways (drill-down)', async () => {
    await seedDemoMap(maps);
    const list = await maps.list();
    const webapp = await maps.get(list.find((m) => m.name === 'Demo web application')!.id);
    const detail = await maps.get(list.find((m) => m.name === 'Demo data tier')!.id);
    expect(webapp.nodes.find((n) => n.label === 'Data tier')!.linkMapId).toBe(detail.id);
    expect(detail.nodes.find((n) => n.label === '← Web application')!.linkMapId).toBe(webapp.id);
  });

  it('stores, returns and diffs a node map link', async () => {
    const target = await maps.create({ name: 'Target' });
    const m = await maps.importMap(sampleMap());
    const linked = await maps.update(m.id, {
      ...m,
      nodes: m.nodes.map((n, i) => (i === 0 ? { ...n, linkMapId: target.id } : n)),
    });
    expect(linked.nodes[0]!.linkMapId).toBe(target.id);
    expect(linked.nodes[1]!.linkMapId).toBeUndefined();
    const [latest] = await maps.listVersions(m.id);
    expect(latest!.summary).toContain('Linked "proxy01" to another map');

    const unlinked = await maps.update(m.id, {
      ...linked,
      nodes: linked.nodes.map(({ linkMapId: _l, ...n }) => n),
    });
    expect(unlinked.nodes[0]!.linkMapId).toBeUndefined();
    const [after] = await maps.listVersions(m.id);
    expect(after!.summary).toContain('Removed the map link of "proxy01"');
  });

  it('keeps map links on duplicate and import (they may point to another instance)', async () => {
    const other = '11111111-1111-4111-8111-111111111111';
    const doc = sampleMap();
    doc.nodes[0] = { ...doc.nodes[0]!, linkMapId: other };
    const imported = await maps.importMap(doc);
    const copy = await maps.duplicate(imported.id);
    expect(imported.nodes.find((n) => n.label === 'proxy01')!.linkMapId).toBe(other);
    expect(copy.nodes.find((n) => n.label === 'proxy01')!.linkMapId).toBe(other);
  });
});
