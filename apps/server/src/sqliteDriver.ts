import { DatabaseSync, type SQLInputValue, type StatementResultingChanges } from 'node:sqlite';

/**
 * Lets Sequelize's SQLite dialect run on Node's built-in `node:sqlite`
 * instead of the native `sqlite3` package (D-41). Passed as `dialectModule`.
 *
 * It implements the part of the sqlite3 API that Sequelize 6 uses:
 * `new Database(file, mode, cb)`, `serialize`, `run`, `all`, `close`, plus the
 * open-mode constants. Callbacks run asynchronously, as with sqlite3.
 *
 * node:sqlite is synchronous, so the busy timeout stays 0: waiting for a lock
 * held by another connection of this process would block the event loop that
 * has to release it. A locked database fails at once with SQLITE_BUSY, and
 * Sequelize's retry (configured in db.ts) tries again after a short delay.
 */

type Params = unknown[] | Record<string, unknown> | undefined;
type RunCallback = (this: { lastID: number; changes: number }, err: Error | null) => void;
type AllCallback = (err: Error | null, rows?: Record<string, unknown>[]) => void;

/** Error with sqlite3's `code` and message format, which Sequelize's formatError() parses. */
export class SqliteError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly errno: number,
  ) {
    super(`${code}: ${message}`);
  }
}

const PRIMARY_CODES: Record<number, string> = {
  5: 'SQLITE_BUSY',
  6: 'SQLITE_LOCKED',
  19: 'SQLITE_CONSTRAINT',
};

function toSqliteError(err: unknown): Error {
  const e = err as { errcode?: number; errstr?: string; message?: string };
  if (typeof e?.errcode !== 'number') return err instanceof Error ? err : new Error(String(err));
  // Extended result codes keep the primary code in the low byte (e.g. 2067 = CONSTRAINT_UNIQUE).
  const code = PRIMARY_CODES[e.errcode & 0xff] ?? 'SQLITE_ERROR';
  // node:sqlite puts the detailed message ("UNIQUE constraint failed: t.a") in message.
  return new SqliteError(code, e.message ?? e.errstr ?? 'error', e.errcode);
}

/** sqlite3 binds booleans as 1/0 and Dates as milliseconds; node:sqlite only takes SQL types. */
function toValue(v: unknown): SQLInputValue {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  return v as SQLInputValue;
}

function bind(params: Params): { positional: SQLInputValue[]; named?: Record<string, SQLInputValue> } {
  if (!params) return { positional: [] };
  if (Array.isArray(params)) return { positional: params.map(toValue) };
  const named: Record<string, SQLInputValue> = {};
  for (const [k, v] of Object.entries(params)) named[k] = toValue(v);
  return { positional: [], named };
}

export class Database {
  static readonly OPEN_READONLY = 0x1;
  static readonly OPEN_READWRITE = 0x2;
  static readonly OPEN_CREATE = 0x4;
  static readonly OPEN_FULLMUTEX = 0x10000;

  readonly filename: string;
  /** Set by Sequelize while the connection belongs to a transaction. */
  uuid?: string;
  private db: DatabaseSync | null = null;

  constructor(filename: string, mode?: number | ((err: Error | null) => void), cb?: (err: Error | null) => void) {
    if (typeof mode === 'function') {
      cb = mode;
      mode = undefined;
    }
    this.filename = filename;
    let error: Error | null = null;
    try {
      const readOnly = typeof mode === 'number' && (mode & Database.OPEN_READWRITE) === 0;
      this.db = new DatabaseSync(filename, { readOnly, timeout: 0 });
    } catch (err) {
      error = toSqliteError(err);
    }
    if (cb) process.nextTick(cb, error);
  }

  get open(): boolean {
    return this.db?.isOpen ?? false;
  }

  /** sqlite3 queues statements in order; node:sqlite runs them in order anyway. */
  serialize(cb?: () => void): void {
    cb?.();
  }

  run(sql: string, params?: Params | RunCallback, cb?: RunCallback): this {
    if (typeof params === 'function') {
      cb = params;
      params = undefined;
    }
    let result: StatementResultingChanges | null = null;
    let error: Error | null = null;
    try {
      result = this.execute(sql, params, 'run') as StatementResultingChanges;
    } catch (err) {
      error = toSqliteError(err);
    }
    const ctx = { lastID: Number(result?.lastInsertRowid ?? 0), changes: Number(result?.changes ?? 0) };
    if (cb) process.nextTick(() => cb.call(ctx, error));
    else if (error) process.nextTick(() => this.emitUnhandled(error));
    return this;
  }

  all(sql: string, params?: Params | AllCallback, cb?: AllCallback): this {
    if (typeof params === 'function') {
      cb = params;
      params = undefined;
    }
    let rows: Record<string, unknown>[] | undefined;
    let error: Error | null = null;
    try {
      // Plain objects: node:sqlite returns null-prototype rows.
      rows = (this.execute(sql, params, 'all') as Record<string, unknown>[]).map((r) => ({ ...r }));
    } catch (err) {
      error = toSqliteError(err);
    }
    if (cb) process.nextTick(cb, error, error ? undefined : rows);
    return this;
  }

  close(cb?: (err: Error | null) => void): void {
    let error: Error | null = null;
    try {
      if (this.db?.isOpen) this.db.close();
    } catch (err) {
      error = toSqliteError(err);
    }
    if (cb) process.nextTick(cb, error);
  }

  private execute(sql: string, params: Params, method: 'run' | 'all'): unknown {
    if (!this.db) throw new SqliteError('SQLITE_MISUSE', 'Database is closed', 21);
    const stmt = this.db.prepare(sql);
    const { positional, named } = bind(params);
    return named ? stmt[method](named, ...positional) : stmt[method](...positional);
  }

  /** sqlite3 emits 'error' on the Database when a run() without callback fails; nobody listens here. */
  private emitUnhandled(error: Error): void {
    process.emitWarning(`SQLite statement failed: ${error.message}`);
  }
}

export default {
  Database,
  OPEN_READONLY: Database.OPEN_READONLY,
  OPEN_READWRITE: Database.OPEN_READWRITE,
  OPEN_CREATE: Database.OPEN_CREATE,
  OPEN_FULLMUTEX: Database.OPEN_FULLMUTEX,
};
