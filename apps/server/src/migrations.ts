import type { Sequelize, Transaction } from 'sequelize';

/**
 * Versioned schema migrations (D-36). Each migration runs once, in order, in
 * its own transaction; applied ids are recorded in `schema_migrations`.
 * Never edit a migration that has been released: add a new one.
 */
export interface Migration {
  id: string;
  up(sequelize: Sequelize, t: Transaction): Promise<void>;
}

async function run(sequelize: Sequelize, t: Transaction, statements: string[]): Promise<void> {
  for (const sql of statements) await sequelize.query(sql, { transaction: t });
}

async function hasColumn(sequelize: Sequelize, t: Transaction, table: string, column: string): Promise<boolean> {
  const [rows] = await sequelize.query(`PRAGMA table_info(\`${table}\`)`, { transaction: t });
  return (rows as { name: string }[]).some((r) => r.name === column);
}

export const MIGRATIONS: Migration[] = [
  {
    // The schema as created by sequelize.sync() up to v0.1. IF NOT EXISTS lets
    // databases created by sync() (with or without map_versions) adopt it.
    id: '001-initial',
    up: (s, t) =>
      run(s, t, [
        'CREATE TABLE IF NOT EXISTS `maps` (`id` UUID PRIMARY KEY, `name` VARCHAR(255) NOT NULL, `description` TEXT, `viewport` JSON, `schemaVersion` INTEGER NOT NULL DEFAULT 1, `createdAt` DATETIME, `updatedAt` DATETIME)',
        "CREATE TABLE IF NOT EXISTS `map_nodes` (`id` UUID PRIMARY KEY, `sortOrder` INTEGER NOT NULL DEFAULT 0, `kind` VARCHAR(255) NOT NULL, `label` VARCHAR(255) NOT NULL DEFAULT '', `icon` VARCHAR(255), `posX` FLOAT NOT NULL, `posY` FLOAT NOT NULL, `width` FLOAT, `height` FLOAT, `parentId` UUID, `binding` JSON NOT NULL, `mapId` UUID NOT NULL REFERENCES `maps` (`id`) ON DELETE CASCADE ON UPDATE CASCADE)",
        'CREATE INDEX IF NOT EXISTS `map_nodes_map_id` ON `map_nodes` (`mapId`)',
        'CREATE TABLE IF NOT EXISTS `map_edges` (`id` UUID PRIMARY KEY, `sortOrder` INTEGER NOT NULL DEFAULT 0, `sourceId` UUID NOT NULL, `targetId` UUID NOT NULL, `label` VARCHAR(255), `style` VARCHAR(255), `arrow` VARCHAR(255), `binding` JSON NOT NULL, `mapId` UUID NOT NULL REFERENCES `maps` (`id`) ON DELETE CASCADE ON UPDATE CASCADE)',
        'CREATE INDEX IF NOT EXISTS `map_edges_map_id` ON `map_edges` (`mapId`)',
        'CREATE TABLE IF NOT EXISTS `map_versions` (`id` UUID PRIMARY KEY, `version` INTEGER NOT NULL, `action` VARCHAR(255) NOT NULL, `author` VARCHAR(255), `summary` JSON NOT NULL, `nodeCount` INTEGER NOT NULL, `edgeCount` INTEGER NOT NULL, `snapshot` JSON NOT NULL, `createdAt` DATETIME, `mapId` UUID NOT NULL REFERENCES `maps` (`id`) ON DELETE CASCADE ON UPDATE CASCADE)',
        'CREATE UNIQUE INDEX IF NOT EXISTS `map_versions_map_id_version` ON `map_versions` (`mapId`, `version`)',
      ]),
  },
  {
    // Drill-down: a node can open another map (D-37). No foreign key: deleting
    // the target map leaves a dangling link, which the UI shows as broken.
    id: '002-node-link-map',
    up: async (s, t) => {
      if (!(await hasColumn(s, t, 'map_nodes', 'linkMapId'))) {
        await run(s, t, ['ALTER TABLE `map_nodes` ADD COLUMN `linkMapId` UUID']);
      }
    },
  },
];

/** Applies all pending migrations. Returns the ids that were applied now. */
export async function migrate(sequelize: Sequelize, migrations: Migration[] = MIGRATIONS): Promise<string[]> {
  await sequelize.query(
    'CREATE TABLE IF NOT EXISTS `schema_migrations` (`id` VARCHAR(255) PRIMARY KEY, `appliedAt` DATETIME NOT NULL)',
  );
  const [rows] = await sequelize.query('SELECT `id` FROM `schema_migrations`');
  const done = new Set((rows as { id: string }[]).map((r) => r.id));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    await sequelize.transaction(async (t) => {
      await m.up(sequelize, t);
      await sequelize.query('INSERT INTO `schema_migrations` (`id`, `appliedAt`) VALUES (?, ?)', {
        replacements: [m.id, new Date().toISOString()],
        transaction: t,
      });
    });
    applied.push(m.id);
  }
  return applied;
}
