/** Plain constants, kept apart from the zod schemas so the browser can use them without loading zod. */

export const NODE_ICONS = ['proxy', 'loadbalancer', 'server', 'database', 'firewall', 'cloud', 'generic'] as const;

export const NODE_KINDS = ['object', 'group', 'label'] as const;

export const NORMALISED_STATES = [
  'ok',
  'warning',
  'critical',
  'unknown',
  'unreachable',
  'pending',
  'stale',
  'notfound',
  'unbound',
] as const;

/** Generous size limits per map that protect the server from absurd payloads. */
export const MAX_NODES = 2000;
export const MAX_EDGES = 4000;
