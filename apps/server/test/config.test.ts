import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('config', () => {
  it('defaults to mock mode without ICINGA_URL', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      icingaMode: 'mock',
      port: 3000,
      pollIntervalSec: 15,
      staleAfterSec: 45,
      authMode: 'none',
    });
    expect(c.databasePath.endsWith('data/icinga-monitoring-map.sqlite')).toBe(true);
  });

  it('keeps using the database file from before the rename', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-cfg-'));
    try {
      const file = path.join(dir, 'icinga-monitoring-map.sqlite');
      const legacy = path.join(dir, 'topomap.sqlite');
      expect(loadConfig({ DATABASE_PATH: file }).databasePath).toBe(file);
      fs.writeFileSync(legacy, '');
      expect(loadConfig({ DATABASE_PATH: file }).databasePath).toBe(legacy);
      fs.writeFileSync(file, '');
      expect(loadConfig({ DATABASE_PATH: file }).databasePath).toBe(file);
      // A custom file name is never redirected.
      expect(loadConfig({ DATABASE_PATH: path.join(dir, 'maps.sqlite') }).databasePath).toBe(
        path.join(dir, 'maps.sqlite'),
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('switches to real mode when ICINGA_URL is set, requiring credentials', () => {
    expect(() => loadConfig({ ICINGA_URL: 'https://icinga:5665' })).toThrow(ConfigError);
    expect(() => loadConfig({ ICINGA_URL: 'https://icinga:5665' })).toThrow(/ICINGA_USER is required/);
    const c = loadConfig({ ICINGA_URL: 'https://icinga:5665/', ICINGA_USER: 'u', ICINGA_PASSWORD: 'p' });
    expect(c.icingaMode).toBe('real');
    expect(c.icingaUrl).toBe('https://icinga:5665');
  });

  it('derives STALE_AFTER_SEC from the poll interval', () => {
    expect(loadConfig({ POLL_INTERVAL_SEC: '10' }).staleAfterSec).toBe(30);
    expect(loadConfig({ POLL_INTERVAL_SEC: '10', STALE_AFTER_SEC: '99' }).staleAfterSec).toBe(99);
  });

  it('requires an editor account for AUTH_MODE=basic', () => {
    expect(() => loadConfig({ AUTH_MODE: 'basic' })).toThrow(/EDITOR_USER is required/);
    expect(() => loadConfig({ AUTH_MODE: 'basic', EDITOR_USER: 'e', EDITOR_PASSWORD: 'p', VIEWER_USER: 'v' })).toThrow(
      /must be set together/,
    );
  });

  it('rejects malformed values with a clear message', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ AUTH_MODE: 'oauth' })).toThrow(/AUTH_MODE/);
  });
});
