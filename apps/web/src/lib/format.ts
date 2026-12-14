import type { IcingaBinding } from '@icinga-monitoring-map/shared';

/** "23 s ago", "4 min ago", "2 h ago", "3 d ago". */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'unknown';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

export function bindingLabel(b: IcingaBinding): string {
  switch (b.kind) {
    case 'none':
      return 'Not bound';
    case 'host':
      return b.includeServices ? `${b.host} (host + services)` : b.host;
    case 'service':
      return `${b.host} ! ${b.service}`;
  }
}

/** Icinga DB Web click-through URL, or null if not configured / unbound. */
export function icingaWebLink(base: string | null, b: IcingaBinding): string | null {
  if (!base) return null;
  const root = base.replace(/\/+$/, '');
  switch (b.kind) {
    case 'none':
      return null;
    case 'host':
      return `${root}/icingadb/host?name=${encodeURIComponent(b.host)}`;
    case 'service':
      return `${root}/icingadb/service?name=${encodeURIComponent(b.service)}&host.name=${encodeURIComponent(b.host)}`;
  }
}

/** Display name of a node: its label, or "Untitled". */
export function nodeTitle(label: string | undefined): string {
  return label || 'Untitled';
}

/**
 * Display name of a connection: "source → target", prefixed by its label as
 * "label (source → target)". `labelOf` returns a node's label, undefined when
 * the node is missing ("?").
 */
export function edgeTitle(
  edge: { source: string; target: string; label?: string },
  labelOf: (nodeId: string) => string | undefined,
): string {
  const end = (id: string) => {
    const label = labelOf(id);
    return label === undefined ? '?' : nodeTitle(label);
  };
  const route = `${end(edge.source)} → ${end(edge.target)}`;
  return edge.label ? `${edge.label} (${route})` : route;
}
