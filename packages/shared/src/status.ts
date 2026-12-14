import type { IcingaBinding, NormalisedState, ObjectStatus, StatusMap, TopoMap } from './types.js';

/**
 * Severity, worst first. Icinga's own states come in the order critical,
 * unknown, warning, unreachable, pending, ok; stale, notfound and
 * unbound are slotted in so a map-level "worst state" is meaningful (D-4).
 */
export const SEVERITY_ORDER: readonly NormalisedState[] = [
  'critical',
  'unknown',
  'warning',
  'unreachable',
  'stale',
  'notfound',
  'pending',
  'ok',
  'unbound',
];

export function severity(state: NormalisedState): number {
  // lower index = worse; return a "badness" score
  return SEVERITY_ORDER.length - SEVERITY_ORDER.indexOf(state);
}

export function worstState(states: Iterable<NormalisedState>, fallback: NormalisedState = 'unbound'): NormalisedState {
  let worst: NormalisedState | null = null;
  for (const s of states) {
    if (worst === null || severity(s) > severity(worst)) worst = s;
  }
  return worst ?? fallback;
}

/** Problem states whose "handled" flag should mute them. */
export function isProblem(state: NormalisedState): boolean {
  return state === 'critical' || state === 'warning' || state === 'unknown' || state === 'unreachable';
}

/** True when a binding names everything it needs (an editor may hold half-filled ones). */
export function isCompleteBinding(b: IcingaBinding): boolean {
  if (b.kind === 'none') return true;
  if (!b.host.trim()) return false;
  return b.kind === 'host' || b.service.trim() !== '';
}

/** Status key for a binding: "host", "host!service", "host!*" (host incl. services); null when unbound or incomplete. */
export function bindingKey(b: IcingaBinding): string | null {
  if (!isCompleteBinding(b)) return null;
  switch (b.kind) {
    case 'none':
      return null;
    case 'host':
      return b.includeServices ? `${b.host}!*` : b.host;
    case 'service':
      return `${b.host}!${b.service}`;
  }
}

export interface StatusRequest {
  hosts: string[];
  services: string[]; // "host!service"
  hostsWithServices: string[];
}

/** Collects the Icinga objects to query for a set of bindings. */
export function collectBindings(bindings: Iterable<IcingaBinding>): StatusRequest {
  const hosts = new Set<string>();
  const services = new Set<string>();
  const hostsWithServices = new Set<string>();
  for (const b of bindings) {
    if (!isCompleteBinding(b)) continue;
    if (b.kind === 'host') {
      hosts.add(b.host);
      if (b.includeServices) hostsWithServices.add(b.host);
    } else if (b.kind === 'service') {
      services.add(`${b.host}!${b.service}`);
    }
  }
  return { hosts: [...hosts].sort(), services: [...services].sort(), hostsWithServices: [...hostsWithServices].sort() };
}

export function mapBindings(map: Pick<TopoMap, 'nodes' | 'edges'>): IcingaBinding[] {
  return [...map.nodes.map((n) => n.binding), ...map.edges.map((e) => e.binding)];
}

/** Distinct status keys of a set of bindings, sorted; unbound and incomplete bindings are skipped. */
export function bindingKeys(bindings: Iterable<IcingaBinding>): string[] {
  const keys = new Set<string>();
  for (const b of bindings) {
    const k = bindingKey(b);
    if (k) keys.add(k);
  }
  return [...keys].sort();
}

export function mapBindingKeys(map: Pick<TopoMap, 'nodes' | 'edges'>): string[] {
  return bindingKeys(mapBindings(map));
}

/** Merges a list of raw statuses into a key→status map, resolving "host!*" aggregates. */
export function resolveStatuses(keys: Iterable<string>, raw: Iterable<ObjectStatus>): StatusMap {
  const byKey = new Map<string, ObjectStatus>();
  for (const s of raw) byKey.set(s.key, s);
  const out: StatusMap = {};
  for (const key of keys) {
    if (key.endsWith('!*')) {
      const host = key.slice(0, -2);
      const members = [...byKey.values()].filter((s) => s.key === host || s.key.startsWith(`${host}!`));
      out[key] = aggregate(key, members);
    } else {
      out[key] = byKey.get(key) ?? notFound(key);
    }
  }
  return out;
}

export function notFound(key: string): ObjectStatus {
  return { key, state: 'notfound', hard: true, handled: false, acknowledged: false, inDowntime: false };
}

/** Worst state of host + services. Prefers unhandled problems over handled ones of the same state. */
export function aggregate(key: string, members: ObjectStatus[]): ObjectStatus {
  const hostKey = key.slice(0, -2);
  if (!members.some((m) => m.key === hostKey)) return notFound(key);
  let worst = members[0]!;
  for (const m of members.slice(1)) {
    const d = severity(m.state) - severity(worst.state);
    if (d > 0 || (d === 0 && worst.handled && !m.handled)) worst = m;
  }
  const label = worst.key === hostKey ? '' : `[${worst.key.slice(hostKey.length + 1)}] `;
  return {
    ...worst,
    key,
    output: worst.output !== undefined ? `${label}${worst.output}` : undefined,
  };
}

/** Shallow equality for change detection. */
export function sameStatus(a: ObjectStatus | undefined, b: ObjectStatus | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.state === b.state &&
    a.hard === b.hard &&
    a.handled === b.handled &&
    a.acknowledged === b.acknowledged &&
    a.inDowntime === b.inDowntime &&
    a.output === b.output &&
    a.lastCheck === b.lastCheck &&
    a.lastStateChange === b.lastStateChange
  );
}

export const STATE_LABELS: Record<NormalisedState, string> = {
  ok: 'OK',
  warning: 'Warning',
  critical: 'Critical',
  unknown: 'Unknown',
  unreachable: 'Unreachable',
  pending: 'Pending',
  stale: 'Stale',
  notfound: 'Not found',
  unbound: 'Unbound',
};
