import {
  bindingKey,
  type IcingaBinding,
  type TopoEdge,
  type TopoMap,
  type TopoNode,
} from '@icinga-monitoring-map/shared';

type Doc = Pick<TopoMap, 'name' | 'description' | 'nodes' | 'edges' | 'viewport'>;

const MAX_LINES = 12;

const bindingText = (b: IcingaBinding) => bindingKey(b) ?? 'none';
const nodeName = (n: TopoNode) => `"${n.label || n.kind}"`;

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Human-readable summary of what changed between two versions of a map
 * ("Renamed …", "Added node …", "Rebound connection …", "Moved 3 nodes").
 * Viewport changes are ignored.
 */
export function diffMaps(prev: Doc | null, next: Doc): string[] {
  if (!prev) return [];
  const lines: string[] = [];
  if (prev.name !== next.name) lines.push(`Renamed "${prev.name}" → "${next.name}"`);
  if ((prev.description ?? '') !== (next.description ?? '')) lines.push('Changed the description');

  const before = new Map(prev.nodes.map((n) => [n.id, n]));
  const after = new Map(next.nodes.map((n) => [n.id, n]));
  const label = (id: string) => {
    const n = after.get(id) ?? before.get(id);
    return n ? n.label || n.kind : '?';
  };

  const added = next.nodes.filter((n) => !before.has(n.id));
  const removed = prev.nodes.filter((n) => !after.has(n.id));
  let moved = 0;
  const nodeLines: string[] = [];
  for (const n of next.nodes) {
    const o = before.get(n.id);
    if (!o) continue;
    if (o.label !== n.label) nodeLines.push(`Renamed node "${o.label}" → "${n.label}"`);
    if (!same(o.binding, n.binding)) {
      nodeLines.push(`Rebound ${nodeName(n)}: ${bindingText(o.binding)} → ${bindingText(n.binding)}`);
    }
    if (o.icon !== n.icon || o.kind !== n.kind) nodeLines.push(`Changed the icon of ${nodeName(n)}`);
    if (o.linkMapId !== n.linkMapId) {
      nodeLines.push(n.linkMapId ? `Linked ${nodeName(n)} to another map` : `Removed the map link of ${nodeName(n)}`);
    }
    if (!same(o.position, n.position) || !same(o.size, n.size) || o.parentId !== n.parentId) moved++;
  }

  const eBefore = new Map(prev.edges.map((e) => [e.id, e]));
  const eAfter = new Map(next.edges.map((e) => [e.id, e]));
  const edgeName = (e: TopoEdge) => `"${label(e.source)}" → "${label(e.target)}"`;
  const edgeLines: string[] = [];
  for (const e of next.edges) {
    const o = eBefore.get(e.id);
    if (!o) {
      edgeLines.push(`Connected ${edgeName(e)}`);
      continue;
    }
    if (!same(o.binding, e.binding)) {
      edgeLines.push(`Rebound connection ${edgeName(e)}: ${bindingText(o.binding)} → ${bindingText(e.binding)}`);
    }
    if (
      (o.label ?? '') !== (e.label ?? '') ||
      o.style !== e.style ||
      o.arrow !== e.arrow ||
      o.source !== e.source ||
      o.target !== e.target
    ) {
      edgeLines.push(`Changed connection ${edgeName(e)}`);
    }
  }
  for (const e of prev.edges) if (!eAfter.has(e.id)) edgeLines.push(`Removed connection ${edgeName(e)}`);

  for (const n of added) lines.push(`Added ${n.kind === 'object' ? 'node' : n.kind} ${nodeName(n)}`);
  for (const n of removed) lines.push(`Removed ${n.kind === 'object' ? 'node' : n.kind} ${nodeName(n)}`);
  lines.push(...nodeLines, ...edgeLines);
  if (moved) lines.push(`Moved or resized ${moved} ${moved === 1 ? 'element' : 'elements'}`);

  if (lines.length > MAX_LINES) {
    const rest = lines.length - (MAX_LINES - 1);
    return [...lines.slice(0, MAX_LINES - 1), `… and ${rest} more changes`];
  }
  return lines;
}
