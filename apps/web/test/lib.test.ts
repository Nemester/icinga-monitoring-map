import { describe, expect, it } from 'vitest';
import type { TopoMap } from '@icinga-monitoring-map/shared';
import { relativeTime, icingaWebLink, bindingLabel, edgeTitle, nodeTitle } from '../src/lib/format';
import {
  DEFAULT_GROUP_SIZE,
  DEFAULT_NODE_SIZE,
  fromFlowEdges,
  fromFlowNodes,
  nodeSize,
  toFlowEdges,
  toFlowNodes,
  type TopoFlowNode,
} from '../src/lib/flow';
import { groupAt, setParent, sortGroupsFirst } from '../src/lib/groups';

const G = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-000000000002';
const B = '00000000-0000-4000-8000-000000000003';
const E = '00000000-0000-4000-8000-000000000004';

const doc: Pick<TopoMap, 'nodes' | 'edges'> = {
  nodes: [
    {
      id: A,
      kind: 'object',
      label: 'web',
      icon: 'server',
      position: { x: 20, y: 30 },
      parentId: G,
      binding: { kind: 'host', host: 'web01', includeServices: true },
    },
    {
      id: G,
      kind: 'group',
      label: 'DMZ',
      position: { x: 100, y: 100 },
      size: { width: 300, height: 200 },
      binding: { kind: 'none' },
    },
    { id: B, kind: 'label', label: 'note', position: { x: 0, y: 0 }, binding: { kind: 'none' } },
  ],
  edges: [
    {
      id: E,
      source: A,
      target: B,
      label: 'HTTPS',
      binding: { kind: 'service', host: 'web01', service: 'http' },
      style: 'dashed',
      arrow: 'both',
    },
  ],
};

describe('format helpers', () => {
  it('formats relative times', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(relativeTime('2026-01-01T11:59:37Z', now)).toBe('23 s ago');
    expect(relativeTime('2026-01-01T11:55:00Z', now)).toBe('5 min ago');
    expect(relativeTime('2026-01-01T09:00:00Z', now)).toBe('3 h ago');
    expect(relativeTime(null, now)).toBe('never');
  });

  it('builds Icinga DB Web links', () => {
    const base = 'https://icinga.example.com/icingaweb2/';
    expect(icingaWebLink(base, { kind: 'host', host: 'db 01' })).toBe(
      'https://icinga.example.com/icingaweb2/icingadb/host?name=db%2001',
    );
    expect(icingaWebLink(base, { kind: 'service', host: 'db01', service: 'disk /' })).toBe(
      'https://icinga.example.com/icingaweb2/icingadb/service?name=disk%20%2F&host.name=db01',
    );
    expect(icingaWebLink(null, { kind: 'host', host: 'x' })).toBeNull();
    expect(icingaWebLink(base, { kind: 'none' })).toBeNull();
  });

  it('labels bindings', () => {
    expect(bindingLabel({ kind: 'host', host: 'h', includeServices: true })).toBe('h (host + services)');
  });
});

describe('titles', () => {
  it('names nodes and connections the same way everywhere', () => {
    const labels = new Map([
      ['a', 'proxy'],
      ['b', ''],
    ]);
    const labelOf = (id: string) => labels.get(id);
    expect(nodeTitle('db')).toBe('db');
    expect(nodeTitle('')).toBe('Untitled');
    expect(edgeTitle({ source: 'a', target: 'b' }, labelOf)).toBe('proxy → Untitled');
    expect(edgeTitle({ source: 'a', target: 'gone', label: 'HTTPS' }, labelOf)).toBe('HTTPS (proxy → ?)');
  });
});

describe('flow conversion', () => {
  it('round-trips nodes and edges, groups first', () => {
    const fn = toFlowNodes(doc.nodes);
    expect(fn[0]!.id).toBe(G);
    expect(fn[0]).toMatchObject({ width: 300, height: 200, type: 'group' });
    const back = fromFlowNodes(fn);
    expect(back).toEqual(expect.arrayContaining(doc.nodes));
    expect(fromFlowEdges(toFlowEdges(doc.edges))).toEqual(doc.edges);
  });
});

describe('group helpers (D-8)', () => {
  it('finds the group under a point and re-parents keeping the absolute position', () => {
    const fn = toFlowNodes(doc.nodes);
    expect(groupAt({ x: 150, y: 150 }, fn)?.id).toBe(G);
    expect(groupAt({ x: 50, y: 50 }, fn)).toBeUndefined();
    const child = fn.find((n) => n.id === A)!;
    const detached = setParent(child, null, fn);
    expect(detached.parentId).toBeUndefined();
    expect(detached.position).toEqual({ x: 120, y: 130 });
    const again = setParent(detached, G, fn);
    expect(again.position).toEqual({ x: 20, y: 30 });
    expect(sortGroupsFirst([again, fn[0]!])[0]!.id).toBe(G);
  });
});

describe('nodeSize', () => {
  const base = { id: A, position: { x: 0, y: 0 }, data: { kind: 'object', label: '', binding: { kind: 'none' } } };
  it('prefers the set size, then the measured size, then the default for the kind', () => {
    const set = { ...base, type: 'group', width: 300, height: 200, measured: { width: 1, height: 1 } } as TopoFlowNode;
    const measured = { ...base, type: 'object', measured: { width: 180, height: 70 } } as TopoFlowNode;
    expect(nodeSize(set)).toEqual({ width: 300, height: 200 });
    expect(nodeSize(measured)).toEqual({ width: 180, height: 70 });
    expect(nodeSize({ ...base, type: 'object' } as TopoFlowNode)).toEqual(DEFAULT_NODE_SIZE);
    expect(nodeSize({ ...base, type: 'group' } as TopoFlowNode)).toEqual(DEFAULT_GROUP_SIZE);
  });
});
