import type { NameEntry, ObjectStatus, ProviderHealth, StatusRequest } from '@icinga-monitoring-map/shared';

export interface EventHandlers {
  /** Object keys ("host" / "host!service") that may have changed. */
  onEvent(keys: string[]): void;
  /** Stream connection state; error explains why it is down. */
  onState(state: { connected: boolean; error?: string }): void;
}

/**
 * The only abstraction that talks to Icinga. RealIcingaService and
 * MockIcingaService implement it.
 */
export interface IcingaService {
  fetchStatuses(req: StatusRequest): Promise<ObjectStatus[]>;
  listHosts(): Promise<NameEntry[]>;
  listServices(host: string): Promise<NameEntry[]>;
  healthCheck(): Promise<ProviderHealth>;
  /** Optional push channel (Icinga /v1/events). Returns an unsubscribe function. */
  subscribeEvents?(handlers: EventHandlers): () => void;
}

export const MAX_LOOKUP_RESULTS = 50;

/** Case-insensitive substring search on name and display name. */
export function searchNames(entries: NameEntry[], q: string, limit = MAX_LOOKUP_RESULTS): NameEntry[] {
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? entries.filter((e) => e.name.toLowerCase().includes(needle) || e.displayName.toLowerCase().includes(needle))
    : entries;
  return [...hits]
    .sort((a, b) => {
      // Prefix matches first, then alphabetical.
      const pa = a.name.toLowerCase().startsWith(needle) ? 0 : 1;
      const pb = b.name.toLowerCase().startsWith(needle) ? 0 : 1;
      return pa - pb || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}
