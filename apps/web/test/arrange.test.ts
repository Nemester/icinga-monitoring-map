import { describe, expect, it } from 'vitest';
import type { TopoEdge, TopoNode } from '@icinga-monitoring-map/shared';
import { align, distribute, type Box } from '../src/lib/arrange';
import { buildClipboard, materialise } from '../src/lib/clipboard';

const boxes: Box[] = [
  { id: 'a', x: 0, y: 10, width: 100, height: 40 },
  { id: 'b', x: 300, y: 80, width: 160, height: 60 },
  { id: 'c', x: 120, y: 200, width: 80, height: 40 },
];

describe('align', () => {
  it('aligns edges and centres to the selection bounds', () => {
    expect([...align(boxes, 'left').values()].map((p) => p.x)).toEqual([0, 0, 0]);
    expect([...align(boxes, 'right').values()].map((p) => p.x)).toEqual([360, 300, 380]);
    expect([...align(boxes, 'top').values()].map((p) => p.y)).toEqual([10, 10, 10]);
    expect([...align(boxes, 'bottom').values()].map((p) => p.y)).toEqual([200, 180, 200]);
    // centre of bounds x: (0 + 460) / 2 = 230
    expect([...align(boxes, 'center').values()].map((p) => p.x)).toEqual([180, 150, 190]);
    // middle of bounds y: (10 + 240) / 2 = 125
    expect([...align(boxes, 'middle').values()].map((p) => p.y)).toEqual([105, 95, 105]);
  });

  it('only moves along one axis and needs two boxes', () => {
    const left = align(boxes, 'left');
    expect(left.get('b')!.y).toBe(80);
    expect(align([boxes[0]!], 'left').size).toBe(0);
  });
});

describe('distribute', () => {
  it('makes gaps equal while keeping the outermost boxes in place', () => {
    const r = distribute(boxes, 'horizontal');
    // sorted by centre x: a (50), c (160), b (380); span 0..460, sizes 340 → gap 60
    expect(r.get('a')).toEqual({ x: 0, y: 10 });
    expect(r.get('c')).toEqual({ x: 160, y: 200 });
    expect(r.get('b')).toEqual({ x: 300, y: 80 });
  });

  it('works vertically and needs three boxes', () => {
    const r = distribute(boxes, 'vertical');
    // a (y 10..50), b (80..140), c (200..240): sizes 140, span 230 → gap 45
    expect(r.get('a')!.y).toBe(10);
    expect(r.get('b')!.y).toBe(95);
    expect(r.get('c')!.y).toBe(200);
    expect(distribute(boxes.slice(0, 2), 'vertical').size).toBe(0);
  });
});

describe('clipboard', () => {
  const G = 'g';
  const nodes: TopoNode[] = [
    {
      id: G,
      kind: 'group',
      label: 'grp',
      position: { x: 100, y: 100 },
      size: { width: 300, height: 200 },
      binding: { kind: 'none' },
    },
    {
      id: 'in',
      kind: 'object',
      label: 'inside',
      position: { x: 10, y: 20 },
      parentId: G,
      binding: { kind: 'host', host: 'h' },
    },
    { id: 'out', kind: 'object', label: 'outside', position: { x: 500, y: 0 }, binding: { kind: 'none' } },
  ];
  const edges: TopoEdge[] = [
    { id: 'e1', source: 'in', target: 'out', binding: { kind: 'none' } },
    { id: 'e2', source: 'out', target: 'in', binding: { kind: 'service', host: 'h', service: 's' } },
  ];
  const abs = (n: TopoNode) => (n.parentId ? { x: n.position.x + 100, y: n.position.y + 100 } : n.position);

  it('copies a group with its children and keeps child positions relative', () => {
    const c = buildClipboard(nodes, edges, [G], abs)!;
    expect(c.nodes.map((n) => n.id)).toEqual([G, 'in']);
    expect(c.nodes[1]).toMatchObject({ parentId: G, position: { x: 10, y: 20 } });
    expect(c.edges).toEqual([]); // 'out' not copied
  });

  it('detaches nodes whose group is not copied (absolute position) and keeps edges between copied nodes', () => {
    const c = buildClipboard(nodes, edges, ['in', 'out'], abs)!;
    const inside = c.nodes.find((n) => n.id === 'in')!;
    expect(inside.parentId).toBeUndefined();
    expect(inside.position).toEqual({ x: 110, y: 120 });
    expect(c.edges.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(buildClipboard(nodes, edges, [], abs)).toBeNull();
  });

  it('materialises with fresh ids, remapped references and offset top-level nodes only', () => {
    const c = buildClipboard(nodes, edges, [G, 'out'], abs)!;
    let i = 0;
    const r = materialise(c, { x: 30, y: 30 }, () => `new-${++i}`);
    const ids = new Set(r.nodes.map((n) => n.id));
    expect([...ids].every((id) => id.startsWith('new-'))).toBe(true);
    const group = r.nodes.find((n) => n.kind === 'group')!;
    const child = r.nodes.find((n) => n.label === 'inside')!;
    expect(group.position).toEqual({ x: 130, y: 130 });
    expect(child.parentId).toBe(group.id);
    expect(child.position).toEqual({ x: 10, y: 20 }); // relative, not offset
    for (const e of r.edges) expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
    // Original content untouched (deep copies).
    expect(nodes[1]!.position).toEqual({ x: 10, y: 20 });
  });
});
