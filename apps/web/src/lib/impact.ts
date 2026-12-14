import {
  bindingKey,
  type IcingaBinding,
  type NormalisedState,
  type StatusMap,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { edgeTitle, nodeTitle } from './format';

/** States that break whatever depends on the element. */
const DOWN = new Set<NormalisedState>(['critical', 'unreachable']);

/**
 * Impact highlighting (D-38). The arrow is the dependency: an edge `a → b`
 * means "a depends on b" (proxy → backend → database). When b is down, a and
 * everything that reaches a along the arrows is affected. Arrows at both ends
 * mean mutual dependency; edges without arrows are not dependencies. A down
 * connection affects the node(s) that depend on it the same way.
 *
 * Returns, for each affected node that is not down itself, the labels of the
 * down elements that cause it (sorted). Groups and text labels are ignored.
 */
export function impactedNodes(map: Pick<TopoMap, 'nodes' | 'edges'>, statuses: StatusMap): Map<string, string[]> {
  const objects = new Map(map.nodes.filter((n) => n.kind === 'object').map((n) => [n.id, n]));
  const isDown = (b: IcingaBinding) => {
    const k = bindingKey(b);
    const s = k ? statuses[k] : undefined;
    return !!s && DOWN.has(s.state);
  };

  // Reverse adjacency: who depends on each node.
  const dependants = new Map<string, string[]>();
  const link = (from: string, on: string) => {
    const list = dependants.get(on) ?? [];
    list.push(from);
    dependants.set(on, list);
  };
  for (const e of map.edges) {
    if (!objects.has(e.source) || !objects.has(e.target) || e.source === e.target) continue;
    const arrow = e.arrow ?? 'forward';
    if (arrow === 'none') continue;
    link(e.source, e.target);
    if (arrow === 'both') link(e.target, e.source);
  }

  const causes = new Map<string, Set<string>>();
  const spread = (start: string, cause: string) => {
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      let set = causes.get(id);
      if (!set) causes.set(id, (set = new Set()));
      set.add(cause);
      for (const d of dependants.get(id) ?? []) queue.push(d);
    }
  };

  for (const n of objects.values()) {
    if (!isDown(n.binding)) continue;
    for (const d of dependants.get(n.id) ?? []) spread(d, nodeTitle(n.label));
  }
  for (const e of map.edges) {
    const arrow = e.arrow ?? 'forward';
    if (arrow === 'none' || !isDown(e.binding)) continue;
    const cause = edgeTitle(e, (id) => objects.get(id)?.label);
    if (objects.has(e.source)) spread(e.source, cause);
    if (arrow === 'both' && objects.has(e.target)) spread(e.target, cause);
  }

  const out = new Map<string, string[]>();
  for (const [id, set] of causes) {
    if (isDown(objects.get(id)!.binding)) continue; // the node's own state already says it
    out.set(id, [...set].sort());
  }
  return out;
}
