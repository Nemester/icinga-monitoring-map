import { createContext, useContext } from 'react';
import {
  bindingKey,
  type IcingaBinding,
  type NormalisedState,
  type ObjectStatus,
  type StatusMap,
} from '@icinga-monitoring-map/shared';

export interface StatusContextValue {
  statuses: StatusMap;
  mode: 'edit' | 'view';
  /** Live view: nodes affected by a down dependency, with the causes (D-38). */
  impact?: Map<string, string[]>;
  /** Live view: node briefly highlighted after picking it in the problem list. */
  highlight?: string | null;
}

export const StatusContext = createContext<StatusContextValue>({ statuses: {}, mode: 'view' });

export interface ResolvedStatus {
  state: NormalisedState;
  status?: ObjectStatus;
  /** Bound, but no status received yet. */
  loading: boolean;
}

export function resolveStatus(statuses: StatusMap, binding: IcingaBinding): ResolvedStatus {
  const key = bindingKey(binding);
  if (!key) return { state: 'unbound', loading: false };
  const status = statuses[key];
  if (!status) return { state: 'unbound', loading: true };
  return { state: status.state, status, loading: false };
}

/** Status of one binding from the surrounding StatusContext. */
export function useResolvedStatus(binding: IcingaBinding): ResolvedStatus {
  const { statuses } = useContext(StatusContext);
  return resolveStatus(statuses, binding);
}

/** Impact and highlight classes for a node (live view only). */
export function useNodeDecoration(id: string): string {
  const { impact, highlight } = useContext(StatusContext);
  const c: string[] = [];
  if (impact?.has(id)) c.push('impacted');
  if (highlight === id) c.push('flash');
  return c.join(' ');
}

export function useCanvasMode(): 'edit' | 'view' {
  return useContext(StatusContext).mode;
}

/** CSS classes shared by nodes and edges for a status. */
export function statusClasses(r: ResolvedStatus): string {
  const c = [`st-${r.state}`];
  if (r.loading) c.push('st-loading');
  if (r.status?.handled) c.push('st-handled');
  if (r.status && !r.status.hard) c.push('st-soft');
  return c.join(' ');
}
