/**
 * Per-browser storage that never throws: localStorage can be missing or
 * blocked (private mode, storage disabled) or full. Reads then return null and
 * writes are dropped, so callers only need a sensible default.
 */

const PREFIX = 'icinga-monitoring-map.';

/** Namespaced key, e.g. storageKey('theme') → "icinga-monitoring-map.theme". */
export function storageKey(name: string): string {
  return PREFIX + name;
}

export function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a value, or removes the key for null. Returns false when storage is unavailable or full. */
export function writeStorage(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
