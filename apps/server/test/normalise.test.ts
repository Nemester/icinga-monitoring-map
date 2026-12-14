import { describe, expect, it } from 'vitest';
import { firstLine, normalise, type IcingaObject } from '../src/services/icinga/normalise.js';

const svc = (attrs: Partial<IcingaObject['attrs']>): IcingaObject => ({
  name: 'web01!http',
  type: 'Service',
  attrs: {
    name: 'http',
    host_name: 'web01',
    state: 0,
    state_type: 1,
    last_check: 1_700_000_000,
    last_check_result: { output: 'HTTP OK' },
    last_state_change: 1_699_000_000,
    acknowledgement: 0,
    downtime_depth: 0,
    last_reachable: true,
    ...attrs,
  },
});
const host = (attrs: Partial<IcingaObject['attrs']>): IcingaObject => ({
  name: 'web01',
  type: 'Host',
  attrs: { name: 'web01', state: 0, state_type: 1, last_check_result: { output: 'PING OK' }, ...attrs },
});

describe('Icinga normalisation', () => {
  it('maps service states 0-3 to ok/warning/critical/unknown', () => {
    expect([0, 1, 2, 3].map((state) => normalise(svc({ state })).state)).toEqual([
      'ok',
      'warning',
      'critical',
      'unknown',
    ]);
  });

  it('maps host UP to ok and DOWN to critical', () => {
    expect(normalise(host({ state: 0 })).state).toBe('ok');
    expect(normalise(host({ state: 1 })).state).toBe('critical');
  });

  it('builds keys as host and host!service', () => {
    expect(normalise(host({})).key).toBe('web01');
    expect(normalise(svc({})).key).toBe('web01!http');
  });

  it('treats a null last_check_result as pending', () => {
    expect(normalise(svc({ last_check_result: null, state: 3 })).state).toBe('pending');
  });

  it('lets last_reachable=false override the raw state', () => {
    expect(normalise(svc({ state: 2, last_reachable: false })).state).toBe('unreachable');
    expect(normalise(host({ state: 1, last_reachable: false })).state).toBe('unreachable');
  });

  it('derives acknowledged / inDowntime / handled', () => {
    expect(normalise(svc({ state: 2, acknowledgement: 1 }))).toMatchObject({
      acknowledged: true,
      inDowntime: false,
      handled: true,
    });
    expect(normalise(svc({ state: 2, downtime_depth: 2 }))).toMatchObject({
      acknowledged: false,
      inDowntime: true,
      handled: true,
    });
    expect(normalise(svc({ state: 2 }))).toMatchObject({ handled: false });
  });

  it('derives hard/soft from state_type', () => {
    expect(normalise(svc({ state_type: 1 })).hard).toBe(true);
    expect(normalise(svc({ state_type: 0 })).hard).toBe(false);
  });

  it('keeps only the first output line, max 300 characters', () => {
    expect(normalise(svc({ last_check_result: { output: 'line one\nline two' } })).output).toBe('line one');
    expect(firstLine('x'.repeat(500))!.length).toBe(300);
  });

  it('converts unix timestamps to ISO 8601 and drops never-checked (-1/0)', () => {
    const s = normalise(svc({}));
    expect(s.lastCheck).toBe(new Date(1_700_000_000_000).toISOString());
    expect(s.lastStateChange).toBe(new Date(1_699_000_000_000).toISOString());
    expect(normalise(svc({ last_check: -1 })).lastCheck).toBeUndefined();
  });
});
