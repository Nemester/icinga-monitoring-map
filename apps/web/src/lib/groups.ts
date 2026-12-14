import { nodeSize, type TopoFlowNode } from './flow';

type XY = { x: number; y: number };

/** Absolute position of a node (groups are never nested, see D-8). */
export function absolutePosition(n: TopoFlowNode, all: TopoFlowNode[]): XY {
  if (!n.parentId) return n.position;
  const p = all.find((g) => g.id === n.parentId);
  return p ? { x: p.position.x + n.position.x, y: p.position.y + n.position.y } : n.position;
}

/** The group whose box contains the point, if any (topmost = last). */
export function groupAt(point: XY, all: TopoFlowNode[], excludeId?: string): TopoFlowNode | undefined {
  return [...all].reverse().find((g) => {
    if (g.type !== 'group' || g.id === excludeId) return false;
    const s = nodeSize(g);
    return (
      point.x >= g.position.x &&
      point.x <= g.position.x + s.width &&
      point.y >= g.position.y &&
      point.y <= g.position.y + s.height
    );
  });
}

/** Moves a node into (or out of) a group, keeping its absolute position. */
export function setParent(node: TopoFlowNode, parentId: string | null, all: TopoFlowNode[]): TopoFlowNode {
  const abs = absolutePosition(node, all);
  const { parentId: _old, extent: _extent, ...rest } = node;
  if (!parentId) return { ...rest, position: abs };
  const parent = all.find((g) => g.id === parentId);
  if (!parent) return { ...rest, position: abs };
  return { ...rest, parentId, position: { x: abs.x - parent.position.x, y: abs.y - parent.position.y } };
}

/** React Flow requires parents before children. */
export function sortGroupsFirst(nodes: TopoFlowNode[]): TopoFlowNode[] {
  return [...nodes.filter((n) => n.type === 'group'), ...nodes.filter((n) => n.type !== 'group')];
}
