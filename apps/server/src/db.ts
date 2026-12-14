import fs from 'node:fs';
import path from 'node:path';
import { Sequelize, Transaction } from 'sequelize';
import { initModels, type Models } from './models/index.js';
import { migrate } from './migrations.js';
import sqliteDriver from './sqliteDriver.js';

export interface Database {
  sequelize: Sequelize;
  models: Models;
  close(): Promise<void>;
}

/** A Sequelize instance for an SQLite file (or ':memory:') on Node's built-in SQLite. */
export function createSequelize(storage: string): Sequelize {
  return new Sequelize({
    dialect: 'sqlite',
    // Node's built-in SQLite instead of the native sqlite3 package (D-41).
    dialectModule: sqliteDriver,
    storage,
    logging: false,
    // Take the write lock at BEGIN: concurrent saves then wait (SQLite busy
    // retry) instead of failing with SQLITE_BUSY on lock upgrade. The driver
    // never waits for a lock itself, so the retry does the waiting.
    transactionType: Transaction.TYPES.IMMEDIATE,
    retry: { max: 20, match: [/SQLITE_BUSY/], backoffBase: 20, backoffExponent: 1.3 },
  });
}

/** Opens the SQLite database, applies pragmas, runs pending migrations and defines models. */
export async function openDatabase(databasePath: string): Promise<Database> {
  if (databasePath !== ':memory:') fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const sequelize = createSequelize(databasePath);
  await sequelize.authenticate();
  if (databasePath !== ':memory:') await sequelize.query('PRAGMA journal_mode = WAL');
  await sequelize.query('PRAGMA foreign_keys = ON');
  await migrate(sequelize);
  const models = initModels(sequelize);
  return { sequelize, models, close: () => sequelize.close() };
}
