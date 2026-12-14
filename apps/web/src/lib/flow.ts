import type { Edge, Node } from '@xyflow/react';
import {
  groupsFirst,
  type EdgeBinding,
  type IcingaBinding,
  type NodeIcon,
  type TopoEdge,
  type TopoMap,
  type TopoNode,
} from '@icinga-monitoring-map/shared';

/** Data carried by React Flow nodes: everything of TopoNode except geometry. */
export type TopoNodeData = {
  kind: TopoNode['kind'];
  label: string;
  icon?: NodeIcon;
  binding: IcingaBinding;
  /** Drill-down target map (D-37). */
  linkMapId?: string;
};
export type TopoFlowNode = Node<TopoNodeData>;

export type TopoEdgeData = {
  label?: string;
  binding: EdgeBinding;
  style?: TopoEdge['style'];
  arrow?: TopoEdge['arrow'];
};
export type TopoFlowEdge = Edge<TopoEdgeData>;

export const DEFAULT_GROUP_SIZE = { width: 360, height: 220 };
/** Typical size of an object node before React Flow has measured it. */
export const DEFAULT_NODE_SIZE = { width: 160, height: 60 };

/** Width and height of a node: set (groups), measured by React Flow, or the default for its kind. */
export function nodeSize(n: TopoFlowNode): { width: number; height: number } {
  const fallback = n.type === 'group' ? DEFAULT_GROUP_SIZE : DEFAULT_NODE_SIZE;
  return {
    width: n.width ?? n.measured?.width ?? fallback.width,
    height: n.height ?? n.measured?.height ?? fallback.height,
  };
}

export function toFlowNodes(nodes: TopoNode[]): TopoFlowNode[] {
  return groupsFirst(nodes).map((n) => {
    const fn: TopoFlowNode = {
      id: n.id,
      type: n.kind,
      position: { ...n.position },
      data: {
        kind: n.kind,
        label: n.label,
        binding: n.binding,
        ...(n.icon ? { icon: n.icon } : {}),
        ...(n.linkMapId ? { linkMapId: n.linkMapId } : {}),
      },
    };
    if (n.parentId) fn.parentId = n.parentId;
    if (n.kind === 'group') {
      const size = n.size ?? DEFAULT_GROUP_SIZE;
      fn.width = size.width;
      fn.height = size.height;
      fn.zIndex = -1;
    }
    return fn;
  });
}

export function toFlowEdges(edges: TopoEdge[]): TopoFlowEdge[] {
  return edges.map((e) => ({
    id: e.id,
    type: 'status',
    source: e.source,
    target: e.target,
    data: {
      binding: e.binding,
      ...(e.label ? { label: e.label } : {}),
      ...(e.style ? { style: e.style } : {}),
      ...(e.arrow ? { arrow: e.arrow } : {}),
    },
  }));
}

const round = (v: number) => Math.round(v * 10) / 10;

export function fromFlowNodes(nodes: TopoFlowNode[]): TopoNode[] {
  return nodes.map((n) => {
    const t: TopoNode = {
      id: n.id,
      kind: n.data.kind,
      label: n.data.label,
      position: { x: round(n.position.x), y: round(n.position.y) },
      binding: n.data.kind === 'label' ? { kind: 'none' } : n.data.binding,
    };
    if (n.data.icon && n.data.kind === 'object') t.icon = n.data.icon;
    if (n.parentId) t.parentId = n.parentId;
    if (n.data.linkMapId) t.linkMapId = n.data.linkMapId;
    if (n.data.kind === 'group') {
      const { width, height } = nodeSize(n);
      t.size = { width: round(width), height: round(height) };
    }
    return t;
  });
}

export function fromFlowEdges(edges: TopoFlowEdge[]): TopoEdge[] {
  return edges.map((e) => {
    const d = e.data ?? { binding: { kind: 'none' as const } };
    const t: TopoEdge = { id: e.id, source: e.source, target: e.target, binding: d.binding };
    if (d.label) t.label = d.label;
    if (d.style) t.style = d.style;
    if (d.arrow) t.arrow = d.arrow;
    return t;
  });
}

/** The savable document content, used for dirty tracking. */
export function serialiseDoc(
  meta: Pick<TopoMap, 'name' | 'description'>,
  nodes: TopoFlowNode[],
  edges: TopoFlowEdge[],
): string {
  return JSON.stringify({ meta, nodes: fromFlowNodes(nodes), edges: fromFlowEdges(edges) });
}
