import { describe, expect, it } from 'vitest';
import type { ObjectStatus, StatusMap, TopoEdge, TopoMap, TopoNode } from '@icinga-monitoring-map/shared';
import { collectProblems } from '../src/lib/problems';
import { impactedNodes } from '../src/lib/impact';
import { fromFlowNodes, toFlowNodes } from '../src/lib/flow';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

function node(label: string, host?: string, extra: Partial<TopoNode> = {}): TopoNode {
  return {
    id: id(),
    kind: 'object',
    label,
    position: { x: 0, y: 0 },
    binding: host ? { kind: 'host', host } : { kind: 'none' },
    ...extra,
  };
}
function edge(source: TopoNode, target: TopoNode, service?: string, label?: string): TopoEdge {
  return {
    id: id(),
    source: source.id,
    target: target.id,
    binding: service ? { kind: 'service', host: source.label, service } : { kind: 'none' },
    ...(label ? { label } : {}),
  };
}
function st(key: string, state: ObjectStatus['state'], extra: Partial<ObjectStatus> = {}): ObjectStatus {
  return { key, state, hard: true, handled: false, acknowledged: false, inDowntime: false, ...extra };
}
const statuses = (...list: ObjectStatus[]): StatusMap => Object.fromEntries(list.map((s) => [s.key, s]));

// proxy → backend → db, backend → cache
const proxy = node('proxy', 'proxy');
const backend = node('backend', 'backend');
const db = node('db', 'db');
const cache = node('cache', 'cache');
const label = { ...node('Title'), kind: 'label' as const };
const map: Pick<TopoMap, 'nodes' | 'edges'> = {
  nodes: [proxy, backend, db, cache, label],
  edges: [edge(proxy, backend), edge(backend, db, 'db-connection', 'MySQL'), edge(backend, cache)],
};

describe('collectProblems', () => {
  it('lists only problem and not-found states, worst first, unhandled before handled', () => {
    const s = statuses(
      st('proxy', 'ok'),
      st('backend', 'warning'),
      st('db', 'critical', { handled: true, acknowledged: true }),
      st('cache', 'critical', { lastStateChange: '2026-01-01T00:00:00Z' }),
      st('backend!db-connection', 'notfound'),
    );
    const rows = collectProblems(map, s);
    expect(rows.map((r) => [r.title, r.state])).toEqual([
      ['cache', 'critical'],
      ['db', 'critical'],
      ['backend', 'warning'],
      ['MySQL (backend → db)', 'notfound'],
    ]);
  });

  it('focuses a node on itself and a connection on both ends', () => {
    const rows = collectProblems(map, statuses(st('db', 'critical'), st('backend!db-connection', 'critical')));
    const byElement = Object.fromEntries(rows.map((r) => [r.element, r.focus]));
    expect(byElement.node).toEqual([db.id]);
    expect(byElement.edge).toEqual([backend.id, db.id]);
  });

  it('sorts equal problems by most recent change, then by title', () => {
    const a = node('a', 'a');
    const b = node('b', 'b');
    const c = node('c', 'c');
    const rows = collectProblems(
      { nodes: [a, b, c], edges: [] },
      statuses(
        st('a', 'warning', { lastStateChange: '2026-01-01T00:00:00Z' }),
        st('b', 'warning', { lastStateChange: '2026-02-01T00:00:00Z' }),
        st('c', 'warning', { lastStateChange: '2026-01-01T00:00:00Z' }),
      ),
    );
    expect(rows.map((r) => r.title)).toEqual(['b', 'a', 'c']);
  });

  it('is empty when everything is fine or not loaded yet', () => {
    expect(collectProblems(map, statuses(st('proxy', 'ok')))).toEqual([]);
    expect(collectProblems(map, {})).toEqual([]);
  });
});

describe('impactedNodes', () => {
  it('marks everything that depends on a down node, with the cause', () => {
    const r = impactedNodes(map, statuses(st('db', 'critical')));
    expect([...r.keys()].sort()).toEqual([proxy.id, backend.id].sort());
    expect(r.get(proxy.id)).toEqual(['db']);
  });

  it('treats unreachable as down, but not warning or unknown', () => {
    expect(impactedNodes(map, statuses(st('cache', 'unreachable'))).has(backend.id)).toBe(true);
    expect(impactedNodes(map, statuses(st('cache', 'warning'), st('db', 'unknown'))).size).toBe(0);
  });

  it('a down connection affects its source and upstream, not its target', () => {
    const r = impactedNodes(map, statuses(st('backend!db-connection', 'critical')));
    expect([...r.keys()].sort()).toEqual([proxy.id, backend.id].sort());
    expect(r.get(backend.id)).toEqual(['MySQL (backend → db)']);
    expect(r.has(db.id)).toBe(false);
  });

  it('collects several causes and does not mark down nodes as impacted', () => {
    const r = impactedNodes(map, statuses(st('db', 'critical'), st('cache', 'critical'), st('backend', 'critical')));
    // backend is down itself: its own badge says so.
    expect(r.has(backend.id)).toBe(false);
    expect(r.get(proxy.id)).toEqual(['backend', 'cache', 'db']);
  });

  it('terminates on cycles and ignores self-loops', () => {
    const a = node('a', 'a');
    const b = node('b', 'b');
    const c = node('c', 'c');
    const cyclic = { nodes: [a, b, c], edges: [edge(a, b), edge(b, a), edge(b, c), edge(c, c)] };
    const r = impactedNodes(cyclic, statuses(st('c', 'critical')));
    expect([...r.keys()].sort()).toEqual([a.id, b.id].sort());
  });

  it('follows the arrows: both = mutual dependency, none = no dependency', () => {
    const a = node('a', 'a');
    const b = node('b', 'b');
    const both = { nodes: [a, b], edges: [{ ...edge(a, b), arrow: 'both' as const }] };
    expect(impactedNodes(both, statuses(st('a', 'critical'))).has(b.id)).toBe(true);
    expect(impactedNodes(both, statuses(st('b', 'critical'))).has(a.id)).toBe(true);
    const none = { nodes: [a, b], edges: [{ ...edge(a, b), arrow: 'none' as const }] };
    expect(impactedNodes(none, statuses(st('b', 'critical'))).size).toBe(0);
    // Forward: the target does not depend on the source.
    expect(impactedNodes({ nodes: [a, b], edges: [edge(a, b)] }, statuses(st('a', 'critical'))).size).toBe(0);
  });

  it('a down connection without arrows affects nobody; with both arrows it affects both ends', () => {
    const a = node('a', 'a');
    const b = node('b', 'b');
    const e = edge(a, b, 'link');
    const s = statuses(st('a!link', 'critical'));
    expect(impactedNodes({ nodes: [a, b], edges: [{ ...e, arrow: 'none' }] }, s).size).toBe(0);
    expect([...impactedNodes({ nodes: [a, b], edges: [{ ...e, arrow: 'both' }] }, s).keys()].sort()).toEqual(
      [a.id, b.id].sort(),
    );
  });

  it('ignores groups and labels', () => {
    const g = { ...node('grp', 'grp'), kind: 'group' as const };
    const x = node('x', 'x');
    const r = impactedNodes({ nodes: [g, x], edges: [edge(x, g)] }, statuses(st('grp', 'critical')));
    expect(r.size).toBe(0);
  });
});

describe('drill-down links in the flow conversion', () => {
  it('round-trips linkMapId and omits it when unset', () => {
    const target = '99999999-9999-4999-8999-999999999999';
    const linked = node('linked', 'h', { linkMapId: target });
    const plain = node('plain', 'h');
    const back = fromFlowNodes(toFlowNodes([linked, plain]));
    expect(back[0]!.linkMapId).toBe(target);
    expect('linkMapId' in back[1]!).toBe(false);
  });

  it('dropping the link in the editor (undefined) removes it from the saved node', () => {
    const [fn] = toFlowNodes([node('n', 'h', { linkMapId: '99999999-9999-4999-8999-999999999999' })]);
    fn!.data = { ...fn!.data, linkMapId: undefined };
    expect('linkMapId' in fromFlowNodes([fn!])[0]!).toBe(false);
  });
});
