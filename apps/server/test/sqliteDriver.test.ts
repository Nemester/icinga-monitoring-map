import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DataTypes, UniqueConstraintError, ForeignKeyConstraintError } from 'sequelize';
import { Database, SqliteError } from '../src/sqliteDriver.js';
import { createSequelize } from '../src/db.js';

const promisify =
  <T>(fn: (cb: (err: Error | null, v?: T) => void) => void) =>
  () =>
    new Promise<T | undefined>((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))));

describe('sqliteDriver (sqlite3-compatible wrapper around node:sqlite, D-41)', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('runs statements with sqlite3 callback semantics', async () => {
    const db = new Database(':memory:');
    await promisify<void>((cb) => db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, flag INTEGER, at INTEGER)', cb))();
    const ctx = await new Promise<{ lastID: number; changes: number }>((resolve, reject) =>
      db.run('INSERT INTO t (flag, at) VALUES (?, ?)', [true, new Date(5000)], function (err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      }),
    );
    expect(ctx).toEqual({ lastID: 1, changes: 1 });
    const rows = await promisify<Record<string, unknown>[]>((cb) => db.all('SELECT * FROM t', [], cb))();
    // Booleans and Dates are bound like sqlite3 does; rows are plain objects.
    expect(rows).toEqual([{ id: 1, flag: 1, at: 5000 }]);
    expect(Object.getPrototypeOf(rows![0])).toBe(Object.prototype);
    db.close();
  });

  it('reports errors with sqlite3 codes, asynchronously', async () => {
    const db = new Database(':memory:');
    db.run('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    db.run('INSERT INTO t VALUES (1)');
    let sync = true;
    const pending = new Promise<Error | null>((resolve) =>
      db.run('INSERT INTO t VALUES (1)', [], (e) => resolve(sync ? new Error('callback ran synchronously') : e)),
    );
    sync = false;
    const err = await pending;
    expect(err).toBeInstanceOf(SqliteError);
    expect((err as SqliteError).code).toBe('SQLITE_CONSTRAINT');
    expect(err!.message).toMatch(/^SQLITE_CONSTRAINT: UNIQUE constraint failed: t.id/);
    const bad = await new Promise<Error | null>((resolve) => db.all('SELECT * FROM missing', [], (e) => resolve(e)));
    expect((bad as SqliteError).code).toBe('SQLITE_ERROR');
  });

  it('fails at once with SQLITE_BUSY instead of blocking while another connection writes', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-driver-'));
    const file = path.join(dir, 'db.sqlite');
    const a = new Database(file);
    const b = new Database(file);
    a.run('CREATE TABLE t (x)');
    a.run('BEGIN IMMEDIATE');
    const started = Date.now();
    const err = await new Promise<Error | null>((resolve) => b.run('BEGIN IMMEDIATE', [], (e) => resolve(e)));
    expect((err as SqliteError).code).toBe('SQLITE_BUSY');
    expect(Date.now() - started).toBeLessThan(500);
    a.run('COMMIT');
    a.close();
    b.close();
  });

  it('opens read-only when the mode lacks OPEN_READWRITE', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-driver-'));
    const file = path.join(dir, 'db.sqlite');
    const rw = new Database(file);
    rw.run('CREATE TABLE t (x)');
    rw.close();
    const ro = new Database(file, Database.OPEN_READONLY);
    const err = await new Promise<Error | null>((resolve) => ro.run('INSERT INTO t VALUES (1)', [], (e) => resolve(e)));
    expect(err?.message).toMatch(/readonly/);
    ro.close();
  });

  it("maps constraint errors to Sequelize's error classes", async () => {
    const sequelize = createSequelize(':memory:');
    await sequelize.query('PRAGMA foreign_keys = ON');
    const Parent = sequelize.define('Parent', { name: { type: DataTypes.STRING, unique: true } });
    const Child = sequelize.define('Child', {});
    Child.belongsTo(Parent, { foreignKey: { allowNull: false } });
    await sequelize.sync();
    await Parent.create({ name: 'a' });
    await expect(Parent.create({ name: 'a' })).rejects.toBeInstanceOf(UniqueConstraintError);
    await expect(Child.create({ ParentId: 999 })).rejects.toBeInstanceOf(ForeignKeyConstraintError);
    await sequelize.close();
  });
});
