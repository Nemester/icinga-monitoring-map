import { describe, expect, it } from 'vitest';
import { aggregate, bindingKey, collectBindings, resolveStatuses, worstState, topoMapSchema } from './index.js';
import type { ObjectStatus } from './index.js';

const st = (key: string, state: ObjectStatus['state'], handled = false): ObjectStatus => ({
  key,
  state,
  hard: true,
  handled,
  acknowledged: handled,
  inDowntime: false,
  output: `${key} is ${state}`,
});

describe('status helpers', () => {
  it('orders severity critical > unknown > warning > unreachable > pending > ok', () => {
    expect(worstState(['ok', 'pending', 'unreachable'])).toBe('unreachable');
    expect(worstState(['warning', 'unreachable'])).toBe('warning');
    expect(worstState(['warning', 'unknown'])).toBe('unknown');
    expect(worstState(['unknown', 'critical', 'ok'])).toBe('critical');
    expect(worstState([])).toBe('unbound');
  });

  it('builds binding keys', () => {
    expect(bindingKey({ kind: 'none' })).toBeNull();
    expect(bindingKey({ kind: 'host', host: 'db01' })).toBe('db01');
    expect(bindingKey({ kind: 'host', host: 'db01', includeServices: true })).toBe('db01!*');
    expect(bindingKey({ kind: 'service', host: 'db01', service: 'disk' })).toBe('db01!disk');
  });

  it('collects unique objects to query', () => {
    const req = collectBindings([
      { kind: 'host', host: 'a' },
      { kind: 'host', host: 'a', includeServices: true },
      { kind: 'service', host: 'b', service: 'x' },
      { kind: 'service', host: 'b', service: 'x' },
      { kind: 'none' },
    ]);
    expect(req).toEqual({ hosts: ['a'], services: ['b!x'], hostsWithServices: ['a'] });
  });

  it('aggregates host + services to the worst, preferring unhandled problems (FR: includeServices)', () => {
    const agg = aggregate('h!*', [
      st('h', 'ok'),
      st('h!disk', 'critical', true),
      st('h!load', 'critical'),
      st('h!x', 'warning'),
    ]);
    expect(agg.state).toBe('critical');
    expect(agg.handled).toBe(false);
    expect(agg.key).toBe('h!*');
    expect(agg.output).toContain('[load]');
  });

  it('marks missing objects as notfound', () => {
    const out = resolveStatuses(['h', 'h!svc', 'missing!*'], [st('h', 'ok')]);
    expect(out['h']!.state).toBe('ok');
    expect(out['h!svc']!.state).toBe('notfound');
    expect(out['missing!*']!.state).toBe('notfound');
  });

  it('rejects unknown schemaVersion with a clear error', () => {
    const r = topoMapSchema.safeParse({
      id: crypto.randomUUID(),
      schemaVersion: 2,
      name: 'x',
      nodes: [],
      edges: [],
      createdAt: '',
      updatedAt: '',
    });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('unsupported schemaVersion');
  });
});
