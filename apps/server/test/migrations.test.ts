import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Sequelize } from 'sequelize';
import { MIGRATIONS, migrate, type Migration } from '../src/migrations.js';
import { createSequelize, openDatabase } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { sampleMap } from './helpers.js';

/** The schema a v0.1 database had: created by sequelize.sync(), before version history existed. */
const LEGACY_SCHEMA = [
  'CREATE TABLE `maps` (`id` UUID PRIMARY KEY, `name` VARCHAR(255) NOT NULL, `description` TEXT, `viewport` JSON, `schemaVersion` INTEGER NOT NULL DEFAULT 1, `createdAt` DATETIME, `updatedAt` DATETIME)',
  "CREATE TABLE `map_nodes` (`id` UUID PRIMARY KEY, `sortOrder` INTEGER NOT NULL DEFAULT 0, `kind` VARCHAR(255) NOT NULL, `label` VARCHAR(255) NOT NULL DEFAULT '', `icon` VARCHAR(255), `posX` FLOAT NOT NULL, `posY` FLOAT NOT NULL, `width` FLOAT, `height` FLOAT, `parentId` UUID, `binding` JSON NOT NULL, `mapId` UUID NOT NULL REFERENCES `maps` (`id`) ON DELETE CASCADE ON UPDATE CASCADE)",
  'CREATE INDEX `map_nodes_map_id` ON `map_nodes` (`mapId`)',
  'CREATE TABLE `map_edges` (`id` UUID PRIMARY KEY, `sortOrder` INTEGER NOT NULL DEFAULT 0, `sourceId` UUID NOT NULL, `targetId` UUID NOT NULL, `label` VARCHAR(255), `style` VARCHAR(255), `arrow` VARCHAR(255), `binding` JSON NOT NULL, `mapId` UUID NOT NULL REFERENCES `maps` (`id`) ON DELETE CASCADE ON UPDATE CASCADE)',
  'CREATE INDEX `map_edges_map_id` ON `map_edges` (`mapId`)',
];

const MAP_ID = '22222222-2222-4222-8222-222222222222';
const NODE_ID = '33333333-3333-4333-8333-333333333333';

async function columns(s: Sequelize, table: string): Promise<string[]> {
  const [rows] = await s.query(`PRAGMA table_info(\`${table}\`)`);
  return (rows as { name: string }[]).map((r) => r.name);
}

async function tables(s: Sequelize): Promise<string[]> {
  const [rows] = await s.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  return (rows as { name: string }[]).map((r) => r.name);
}

describe('schema migrations', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-migrate-'));
    file = path.join(dir, 'db.sqlite');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const open = () => createSequelize(file);

  it('creates the full schema in an empty database and records every migration', async () => {
    const s = open();
    expect(await migrate(s)).toEqual(MIGRATIONS.map((m) => m.id));
    expect(await tables(s)).toEqual(['map_edges', 'map_nodes', 'map_versions', 'maps', 'schema_migrations']);
    expect(await columns(s, 'map_nodes')).toContain('linkMapId');
    await s.close();
  });

  it('is idempotent: a second run applies nothing', async () => {
    const s = open();
    await migrate(s);
    expect(await migrate(s)).toEqual([]);
    const [rows] = await s.query('SELECT COUNT(*) AS n FROM schema_migrations');
    expect((rows as { n: number }[])[0]!.n).toBe(MIGRATIONS.length);
    await s.close();
  });

  it('upgrades a v0.1 database created by sync() and keeps its maps', async () => {
    const legacy = open();
    for (const sql of LEGACY_SCHEMA) await legacy.query(sql);
    await legacy.query(
      `INSERT INTO maps (id, name, schemaVersion, createdAt, updatedAt) VALUES ('${MAP_ID}', 'Old map', 1, '2026-01-01 00:00:00.000 +00:00', '2026-01-01 00:00:00.000 +00:00')`,
    );
    await legacy.query(
      `INSERT INTO map_nodes (id, kind, label, posX, posY, binding, mapId) VALUES ('${NODE_ID}', 'object', 'web01', 10, 20, '{"kind":"host","host":"web01"}', '${MAP_ID}')`,
    );
    await legacy.close();

    const db = await openDatabase(file);
    const maps = new MapService(db.sequelize, db.models);
    const old = await maps.get(MAP_ID);
    expect(old.name).toBe('Old map');
    expect(old.nodes).toEqual([
      {
        id: NODE_ID,
        kind: 'object',
        label: 'web01',
        position: { x: 10, y: 20 },
        binding: { kind: 'host', host: 'web01' },
      },
    ]);
    // The new column and the version table work on the upgraded database.
    const target = await maps.create({ name: 'Target' });
    const saved = await maps.update(MAP_ID, { ...old, nodes: [{ ...old.nodes[0]!, linkMapId: target.id }] });
    expect(saved.nodes[0]!.linkMapId).toBe(target.id);
    expect((await maps.listVersions(MAP_ID)).map((v) => v.action)).toEqual(['save', 'baseline']);
    await db.close();
  });

  it('rolls back a failing migration and does not record it', async () => {
    const s = open();
    const broken: Migration[] = [
      ...MIGRATIONS,
      {
        id: '999-broken',
        up: async (q, t) => {
          await q.query('CREATE TABLE half_done (id INTEGER)', { transaction: t });
          await q.query('THIS IS NOT SQL', { transaction: t });
        },
      },
    ];
    await expect(migrate(s, broken)).rejects.toThrow();
    expect(await tables(s)).not.toContain('half_done');
    const [rows] = await s.query("SELECT id FROM schema_migrations WHERE id = '999-broken'");
    expect(rows).toEqual([]);
    await s.close();
  });

  it('the models match the migrated schema (saving a full map works on a fresh database)', async () => {
    const db = await openDatabase(file);
    const maps = new MapService(db.sequelize, db.models);
    const m = await maps.importMap(sampleMap());
    expect((await maps.get(m.id)).nodes).toHaveLength(3);
    await db.close();
  });
});
