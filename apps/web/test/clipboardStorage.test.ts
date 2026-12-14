import { afterEach, describe, expect, it } from 'vitest';
import type { TopoNode } from '@icinga-monitoring-map/shared';
import { readClipboard, writeClipboard, type ClipboardContent } from '../src/lib/clipboard';

/** Minimal localStorage stand-in whose quota can be exceeded on demand. */
class FakeStorage {
  data = new Map<string, string>();
  full = false;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.full) throw new DOMException('quota', 'QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const node = (label: string): TopoNode => ({
  id: crypto.randomUUID(),
  kind: 'object',
  label,
  position: { x: 0, y: 0 },
  binding: { kind: 'none' },
});
const content = (label: string): ClipboardContent => ({
  kind: 'icinga-monitoring-map-clipboard',
  version: 1,
  nodes: [node(label)],
  edges: [],
});

describe('clipboard storage', () => {
  const g = globalThis as unknown as { localStorage?: FakeStorage };
  afterEach(() => {
    delete g.localStorage;
  });

  it('round-trips through storage (works across tabs)', () => {
    g.localStorage = new FakeStorage();
    writeClipboard(content('A'));
    expect(readClipboard()!.nodes[0]!.label).toBe('A');
  });

  it('#7 pastes the latest copy, not stale storage, when storage is full', () => {
    const store = new FakeStorage();
    g.localStorage = store;
    writeClipboard(content('A'));
    store.full = true;
    writeClipboard(content('B'));
    expect(readClipboard()!.nodes[0]!.label).toBe('B');
  });

  it('ignores invalid data in storage', () => {
    const store = new FakeStorage();
    g.localStorage = store;
    writeClipboard(content('C'));
    store.data.set(
      'icinga-monitoring-map.clipboard',
      JSON.stringify({ kind: 'icinga-monitoring-map-clipboard', version: 1, nodes: [{ id: 'x' }], edges: [] }),
    );
    expect(readClipboard()!.nodes[0]!.label).toBe('C'); // falls back to the in-memory copy
  });
});
