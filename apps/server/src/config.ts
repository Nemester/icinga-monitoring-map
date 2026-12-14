import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AuthMode, IcingaMode } from '@icinga-monitoring-map/shared';

export interface Config {
  port: number;
  databasePath: string;
  icingaMode: IcingaMode;
  icingaUrl: string | null;
  icingaUser: string | null;
  icingaPassword: string | null;
  icingaCaFile: string | null;
  icingaInsecureTls: boolean;
  pollIntervalSec: number;
  staleAfterSec: number;
  icingaWebUrl: string | null;
  authMode: AuthMode;
  editorUser: string | null;
  editorPassword: string | null;
  viewerUser: string | null;
  viewerPassword: string | null;
  mockFlipIntervalSec: number;
  logLevel: string;
  /** AUTH_MODE=none: request header carrying the user name set by the reverse proxy (lower case). */
  authUserHeader: string | null;
  mapVersionLimit: number;
  /** Use Icinga's /v1/events stream for near-real-time updates. */
  icingaEvents: boolean;
  /** Full poll interval while the event stream is connected (safety net). */
  eventsFallbackPollSec: number;
  /**
   * The app is reached over HTTPS (usually through a TLS proxy). When false,
   * the CSP has no upgrade-insecure-requests and no HSTS header is sent, so
   * the app also works over plain HTTP.
   */
  https: boolean;
}

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optStr = z.preprocess(emptyToUndefined, z.string().optional());
const optUrl = z.preprocess(emptyToUndefined, z.url().optional());
/** Boolean env var (true/false, 1/0, yes/no); `fallback` when unset or empty. */
const flag = (fallback: boolean) =>
  z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false', '1', '0', 'yes', 'no'])
      .optional()
      .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1' || v === 'yes')),
  );
const posInt = (def: number) => z.preprocess(emptyToUndefined, z.coerce.number().int().positive().default(def));

const envSchema = z
  .object({
    PORT: posInt(3000),
    DATABASE_PATH: z.preprocess(emptyToUndefined, z.string().default('./data/icinga-monitoring-map.sqlite')),
    ICINGA_MODE: z.preprocess(emptyToUndefined, z.enum(['real', 'mock']).optional()),
    ICINGA_URL: optUrl,
    ICINGA_USER: optStr,
    ICINGA_PASSWORD: optStr,
    ICINGA_CA_FILE: optStr,
    ICINGA_INSECURE_TLS: flag(false),
    POLL_INTERVAL_SEC: posInt(15),
    STALE_AFTER_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
    ICINGA_WEB_URL: optUrl,
    AUTH_MODE: z.preprocess(emptyToUndefined, z.enum(['none', 'basic']).default('none')),
    EDITOR_USER: optStr,
    EDITOR_PASSWORD: optStr,
    VIEWER_USER: optStr,
    VIEWER_PASSWORD: optStr,
    MOCK_FLIP_INTERVAL_SEC: posInt(20),
    AUTH_USER_HEADER: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9-]+$/, 'must be a header name such as X-Forwarded-User')
        .optional(),
    ),
    MAP_VERSION_LIMIT: posInt(200),
    ICINGA_EVENTS: flag(true),
    HTTPS: flag(true),
    EVENTS_FALLBACK_POLL_SEC: posInt(300),
    LOG_LEVEL: z.preprocess(
      emptyToUndefined,
      z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    ),
  })
  .superRefine((e, ctx) => {
    if (icingaModeOf(e) === 'real') {
      for (const k of ['ICINGA_URL', 'ICINGA_USER', 'ICINGA_PASSWORD'] as const) {
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: `${k} is required when ICINGA_MODE=real` });
      }
      if (e.ICINGA_CA_FILE && !fs.existsSync(e.ICINGA_CA_FILE)) {
        ctx.addIssue({ code: 'custom', path: ['ICINGA_CA_FILE'], message: `file not found: ${e.ICINGA_CA_FILE}` });
      }
    }
    if (e.AUTH_MODE === 'basic') {
      for (const k of ['EDITOR_USER', 'EDITOR_PASSWORD'] as const) {
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: `${k} is required when AUTH_MODE=basic` });
      }
      if (!!e.VIEWER_USER !== !!e.VIEWER_PASSWORD) {
        ctx.addIssue({
          code: 'custom',
          path: ['VIEWER_USER'],
          message: 'VIEWER_USER and VIEWER_PASSWORD must be set together',
        });
      }
      if (e.VIEWER_USER && e.VIEWER_USER === e.EDITOR_USER) {
        ctx.addIssue({ code: 'custom', path: ['VIEWER_USER'], message: 'VIEWER_USER must differ from EDITOR_USER' });
      }
    }
  });

/** ICINGA_MODE, or "real" when only ICINGA_URL is set. */
function icingaModeOf(e: { ICINGA_MODE?: IcingaMode; ICINGA_URL?: string }): IcingaMode {
  return e.ICINGA_MODE ?? (e.ICINGA_URL ? 'real' : 'mock');
}

const withoutTrailingSlash = (url: string | undefined) => url?.replace(/\/+$/, '') ?? null;

export class ConfigError extends Error {}

const DB_FILE = 'icinga-monitoring-map.sqlite';
/** File name used before the app was renamed from "Icinga Topology Map". */
export const LEGACY_DB_FILE = 'topomap.sqlite';

/**
 * Keeps existing installations on their data after the rename: when the
 * configured file has the new default name but only the old file exists next
 * to it, use the old file.
 */
function withLegacyDatabase(file: string): string {
  if (path.basename(file) !== DB_FILE || fs.existsSync(file)) return file;
  const legacy = path.join(path.dirname(file), LEGACY_DB_FILE);
  return fs.existsSync(legacy) ? legacy : file;
}

/** Parses and validates configuration from an env object. Throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = envSchema.safeParse(env);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const e = r.data;
  return {
    port: e.PORT,
    databasePath: e.DATABASE_PATH === ':memory:' ? ':memory:' : withLegacyDatabase(path.resolve(e.DATABASE_PATH)),
    icingaMode: icingaModeOf(e),
    icingaUrl: withoutTrailingSlash(e.ICINGA_URL),
    icingaUser: e.ICINGA_USER ?? null,
    icingaPassword: e.ICINGA_PASSWORD ?? null,
    icingaCaFile: e.ICINGA_CA_FILE ?? null,
    icingaInsecureTls: e.ICINGA_INSECURE_TLS,
    pollIntervalSec: e.POLL_INTERVAL_SEC,
    staleAfterSec: e.STALE_AFTER_SEC ?? 3 * e.POLL_INTERVAL_SEC,
    icingaWebUrl: withoutTrailingSlash(e.ICINGA_WEB_URL),
    authMode: e.AUTH_MODE,
    editorUser: e.EDITOR_USER ?? null,
    editorPassword: e.EDITOR_PASSWORD ?? null,
    viewerUser: e.VIEWER_USER ?? null,
    viewerPassword: e.VIEWER_PASSWORD ?? null,
    mockFlipIntervalSec: e.MOCK_FLIP_INTERVAL_SEC,
    logLevel: e.LOG_LEVEL,
    authUserHeader: e.AUTH_USER_HEADER?.toLowerCase() ?? null,
    mapVersionLimit: e.MAP_VERSION_LIMIT,
    icingaEvents: e.ICINGA_EVENTS,
    eventsFallbackPollSec: e.EVENTS_FALLBACK_POLL_SEC,
    https: e.HTTPS,
  };
}

/** Loads ./.env into process.env if present (development convenience). Existing env vars win. */
export function loadDotEnv(file = '.env'): void {
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
