import type { NormalisedState, ObjectStatus } from '@icinga-monitoring-map/shared';

/** Subset of Icinga 2 API object attrs requested by RealIcingaService. */
export interface IcingaAttrs {
  name: string;
  display_name?: string;
  host_name?: string;
  state?: number;
  state_type?: number;
  last_check?: number; // unix seconds, -1 if never
  last_check_result?: { output?: string; state?: number } | null;
  last_state_change?: number;
  acknowledgement?: number;
  downtime_depth?: number;
  last_reachable?: boolean;
}

export interface IcingaObject {
  name: string; // "host" or "host!service"
  type: 'Host' | 'Service';
  attrs: IcingaAttrs;
}

const MAX_OUTPUT = 300;

function isoFromUnix(sec: number | undefined): string | undefined {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return undefined;
  return new Date(Math.round(sec * 1000)).toISOString();
}

export function firstLine(output: string | undefined): string | undefined {
  if (output == null) return undefined;
  const line = output.split(/\r?\n/, 1)[0] ?? '';
  return line.length > MAX_OUTPUT ? `${line.slice(0, MAX_OUTPUT - 1)}…` : line;
}

function rawState(type: 'Host' | 'Service', state: number | undefined): NormalisedState {
  if (type === 'Host') return state === 0 ? 'ok' : 'critical';
  switch (state) {
    case 0:
      return 'ok';
    case 1:
      return 'warning';
    case 2:
      return 'critical';
    default:
      return 'unknown';
  }
}

/** Maps one Icinga host/service object to an ObjectStatus. */
export function normalise(obj: IcingaObject): ObjectStatus {
  const a = obj.attrs;
  const key = obj.type === 'Host' ? a.name || obj.name : `${a.host_name}!${a.name}`;
  let state: NormalisedState;
  if (a.last_check_result == null) state = 'pending';
  else if (a.last_reachable === false) state = 'unreachable';
  else state = rawState(obj.type, a.state);
  const acknowledged = (a.acknowledgement ?? 0) > 0;
  const inDowntime = (a.downtime_depth ?? 0) > 0;
  const out: ObjectStatus = {
    key,
    state,
    hard: a.state_type === 1,
    handled: acknowledged || inDowntime,
    acknowledged,
    inDowntime,
  };
  const output = firstLine(a.last_check_result?.output);
  if (output !== undefined) out.output = output;
  const lastCheck = isoFromUnix(a.last_check);
  if (lastCheck) out.lastCheck = lastCheck;
  const lastChange = isoFromUnix(a.last_state_change);
  if (lastChange) out.lastStateChange = lastChange;
  return out;
}
