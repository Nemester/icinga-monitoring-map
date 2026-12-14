import {
  createIdRemapper,
  MAX_EDGES,
  MAX_NODES,
  topoEdgeSchema,
  topoNodeSchema,
  type TopoEdge,
  type TopoNode,
} from '@icinga-monitoring-map/shared';
import { z } from 'zod';
import { readStorage, storageKey, writeStorage } from './storage';

/**
 * Editor clipboard (copy / cut / paste / duplicate). The content is plain map
 * JSON, so it can be pasted into another map, also in another tab of the same
 * browser (stored in localStorage when available).
 */
export interface ClipboardContent {
  kind: 'icinga-monitoring-map-clipboard';
  version: 1;
  /** Nodes; positions are absolute unless the node's parent group is part of the copy. */
  nodes: TopoNode[];
  /** Only connections whose both ends are copied. */
  edges: TopoEdge[];
}

const KEY = storageKey('clipboard');

/** Storage is shared with other tabs (and other code), so validate before use. */
const clipboardSchema = z.object({
  kind: z.literal('icinga-monitoring-map-clipboard'),
  version: z.literal(1),
  nodes: z.array(topoNodeSchema).max(MAX_NODES),
  edges: z.array(topoEdgeSchema).max(MAX_EDGES),
});
let memory: ClipboardContent | null = null;

/**
 * Builds clipboard content from the selected node ids. Children of selected
 * groups are included; nodes whose group is not copied get absolute positions.
 */
export function buildClipboard(
  nodes: TopoNode[],
  edges: TopoEdge[],
  selectedIds: Iterable<string>,
  absolute: (n: TopoNode) => { x: number; y: number },
): ClipboardContent | null {
  const ids = new Set(selectedIds);
  for (const n of nodes) if (n.parentId && ids.has(n.parentId)) ids.add(n.id);
  const picked = nodes.filter((n) => ids.has(n.id));
  if (picked.length === 0) return null;
  const copied: TopoNode[] = picked.map((n) => {
    if (n.parentId && ids.has(n.parentId)) return structuredClone(n);
    const { parentId: _p, ...rest } = structuredClone(n);
    return { ...rest, position: absolute(n) };
  });
  const copiedEdges = edges.filter((e) => ids.has(e.source) && ids.has(e.target)).map((e) => structuredClone(e));
  return { kind: 'icinga-monitoring-map-clipboard', version: 1, nodes: copied, edges: copiedEdges };
}

/**
 * Turns clipboard content into new elements: fresh ids, references remapped,
 * top-level nodes moved by `offset`.
 */
export function materialise(
  content: ClipboardContent,
  offset: { x: number; y: number },
  newId: () => string,
): { nodes: TopoNode[]; edges: TopoEdge[] } {
  const idFor = createIdRemapper(newId);
  const nodes = content.nodes.map((n) => ({
    ...n,
    id: idFor(n.id),
    ...(n.parentId ? { parentId: idFor(n.parentId) } : {}),
    position: n.parentId ? n.position : { x: n.position.x + offset.x, y: n.position.y + offset.y },
  }));
  const edges = content.edges.map((e) => ({ ...e, id: idFor(e.id), source: idFor(e.source), target: idFor(e.target) }));
  return { nodes, edges };
}

export function writeClipboard(c: ClipboardContent): void {
  memory = c;
  // Storage unavailable or full: drop the old entry so paste does not pick up
  // stale content; the in-memory copy still works in this tab.
  if (!writeStorage(KEY, JSON.stringify(c))) writeStorage(KEY, null);
}

export function readClipboard(): ClipboardContent | null {
  const raw = readStorage(KEY);
  if (raw) {
    try {
      const parsed = clipboardSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data as ClipboardContent;
    } catch {
      /* not JSON: fall back to memory */
    }
  }
  return memory;
}
