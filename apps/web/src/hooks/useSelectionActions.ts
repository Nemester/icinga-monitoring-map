import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { TopoNode } from '@icinga-monitoring-map/shared';
import { align, distribute, type AlignMode, type Axis, type Box } from '../lib/arrange';
import { buildClipboard, materialise, readClipboard, writeClipboard, type ClipboardContent } from '../lib/clipboard';
import {
  fromFlowEdges,
  fromFlowNodes,
  nodeSize,
  toFlowEdges,
  toFlowNodes,
  type TopoFlowEdge,
  type TopoFlowNode,
} from '../lib/flow';
import { absolutePosition, sortGroupsFirst } from '../lib/groups';
import { uuid } from '../lib/uuid';

/** How far each paste or duplicate is shifted from the original. */
const PASTE_OFFSET = 30;

export type ArrangeOp = { align: AlignMode } | { distribute: Axis };

/**
 * Editor actions on the current selection: copy, paste, duplicate, select all,
 * align and distribute. `state` always holds the latest nodes and edges;
 * `record` is called before each change (undo history).
 */
export function useSelectionActions(
  state: RefObject<{ nodes: TopoFlowNode[]; edges: TopoFlowEdge[] }>,
  setNodes: Dispatch<SetStateAction<TopoFlowNode[]>>,
  setEdges: Dispatch<SetStateAction<TopoFlowEdge[]>>,
  record: () => void,
) {
  const pasteCount = useRef(0);
  const clipboardFromSelection = useCallback((): ClipboardContent | null => {
    const { nodes: ns, edges: es } = state.current;
    const byId = new Map(ns.map((n) => [n.id, n]));
    return buildClipboard(
      fromFlowNodes(ns),
      fromFlowEdges(es),
      ns.filter((n) => n.selected).map((n) => n.id),
      (n: TopoNode) => {
        const f = byId.get(n.id);
        return f ? absolutePosition(f, ns) : n.position;
      },
    );
  }, [state]);

  const insertContent = useCallback(
    (content: ClipboardContent, offset: { x: number; y: number }) => {
      record();
      const { nodes: tn, edges: te } = materialise(content, offset, uuid);
      const newNodes = toFlowNodes(tn).map((n) => ({ ...n, selected: true }));
      const newEdges = toFlowEdges(te).map((e) => ({ ...e, selected: true }));
      setNodes((ns) => sortGroupsFirst([...ns.map((n) => ({ ...n, selected: false })), ...newNodes]));
      setEdges((es) => [...es.map((e) => ({ ...e, selected: false })), ...newEdges]);
    },
    [record, setNodes, setEdges],
  );

  const copySelection = useCallback((): boolean => {
    const c = clipboardFromSelection();
    if (!c) return false;
    writeClipboard(c);
    pasteCount.current = 0;
    return true;
  }, [clipboardFromSelection]);

  const paste = useCallback(() => {
    const c = readClipboard();
    if (!c || c.nodes.length === 0) return;
    pasteCount.current += 1;
    const d = PASTE_OFFSET * pasteCount.current;
    insertContent(c, { x: d, y: d });
  }, [insertContent]);

  const duplicateSelection = useCallback(() => {
    const c = clipboardFromSelection();
    if (c) insertContent(c, { x: PASTE_OFFSET, y: PASTE_OFFSET });
  }, [clipboardFromSelection, insertContent]);

  const selectAll = useCallback(() => {
    setNodes((ns) => ns.map((n) => ({ ...n, selected: true })));
    setEdges((es) => es.map((e) => ({ ...e, selected: true })));
  }, [setNodes, setEdges]);

  const arrange = useCallback(
    (op: ArrangeOp) => {
      const ns = state.current.nodes;
      const selected = ns.filter((n) => n.selected);
      const selectedIds = new Set(selected.map((n) => n.id));
      // A child moves with its group; arrange only the outermost selected nodes.
      const boxes: Box[] = selected
        .filter((n) => !(n.parentId && selectedIds.has(n.parentId)))
        .map((n) => {
          const p = absolutePosition(n, ns);
          return { id: n.id, ...p, ...nodeSize(n) };
        });
      const moves = 'align' in op ? align(boxes, op.align) : distribute(boxes, op.distribute);
      if (moves.size === 0) return;
      record();
      setNodes((cur) =>
        cur.map((n) => {
          const m = moves.get(n.id);
          if (!m) return n;
          const parent = n.parentId ? cur.find((g) => g.id === n.parentId) : undefined;
          const pos = parent ? { x: m.x - parent.position.x, y: m.y - parent.position.y } : m;
          return { ...n, position: { x: Math.round(pos.x), y: Math.round(pos.y) } };
        }),
      );
    },
    [state, record, setNodes],
  );

  return { copySelection, paste, duplicateSelection, selectAll, arrange };
}
