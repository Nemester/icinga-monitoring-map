import {
  bindingKey,
  isProblem,
  severity,
  type IcingaBinding,
  type NormalisedState,
  type ObjectStatus,
  type StatusMap,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { edgeTitle, nodeTitle } from './format';

/** One row of the problem list beside the live view. */
export interface Problem {
  /** Node or edge id. */
  elementId: string;
  element: 'node' | 'edge';
  title: string;
  binding: IcingaBinding;
  state: NormalisedState;
  status: ObjectStatus;
  /** Node ids to zoom to when the row is clicked. */
  focus: string[];
}

/** Problem states plus "not found" (usually a typo in a binding, worth fixing). */
const LISTED = (s: NormalisedState) => isProblem(s) || s === 'notfound';

/**
 * Non-OK bound elements of a map, worst first: by severity, then unhandled
 * before handled, then most recent state change first, then by title.
 */
export function collectProblems(map: Pick<TopoMap, 'nodes' | 'edges'>, statuses: StatusMap): Problem[] {
  const labels = new Map(map.nodes.map((n) => [n.id, n.label]));
  const out: Problem[] = [];
  const add = (p: Omit<Problem, 'state' | 'status'>) => {
    const key = bindingKey(p.binding);
    const status = key ? statuses[key] : undefined;
    if (status && LISTED(status.state)) out.push({ ...p, state: status.state, status });
  };
  for (const n of map.nodes) {
    if (n.kind === 'label') continue;
    add({ elementId: n.id, element: 'node', title: nodeTitle(n.label), binding: n.binding, focus: [n.id] });
  }
  for (const e of map.edges) {
    add({
      elementId: e.id,
      element: 'edge',
      title: edgeTitle(e, (id) => labels.get(id)),
      binding: e.binding,
      focus: [e.source, e.target],
    });
  }
  const changed = (p: Problem) => Date.parse(p.status.lastStateChange ?? '') || 0;
  return out.sort(
    (a, b) =>
      severity(b.state) - severity(a.state) ||
      Number(a.status.handled) - Number(b.status.handled) ||
      changed(b) - changed(a) ||
      a.title.localeCompare(b.title),
  );
}
