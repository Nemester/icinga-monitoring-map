import type { StatusStats } from './StatusService.js';

export interface MetricsInput {
  version: string;
  mode: string;
  maps: number;
  status: StatusStats;
  uptimeSeconds: number;
}

type Sample = { labels?: Record<string, string>; value: number };

const escape = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

function metric(name: string, type: 'gauge' | 'counter', help: string, samples: Sample[]): string {
  const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`];
  for (const s of samples) {
    const labels = s.labels
      ? `{${Object.entries(s.labels)
          .map(([k, v]) => `${k}="${escape(v)}"`)
          .join(',')}}`
      : '';
    lines.push(`${name}${labels} ${Number.isFinite(s.value) ? s.value : 'NaN'}`);
  }
  return lines.join('\n');
}

const one = (value: number | boolean): Sample[] => [{ value: Number(value) }];

/** The app's own health in the Prometheus text exposition format (D-39). */
export function formatMetrics(m: MetricsInput): string {
  const s = m.status;
  return (
    [
      metric('icinga_monitoring_map_info', 'gauge', 'App version and Icinga mode.', [
        { labels: { version: m.version, mode: m.mode }, value: 1 },
      ]),
      metric(
        'icinga_monitoring_map_uptime_seconds',
        'gauge',
        'Seconds since the app started.',
        one(Math.round(m.uptimeSeconds)),
      ),
      metric('icinga_monitoring_map_maps', 'gauge', 'Number of stored maps.', one(m.maps)),
      metric('icinga_monitoring_map_icinga_up', 'gauge', '1 if the last Icinga request succeeded.', one(s.providerOk)),
      metric(
        'icinga_monitoring_map_icinga_last_success_timestamp_seconds',
        'gauge',
        'Unix time of the last successful Icinga request (0 = never).',
        one(s.lastSuccessAt ? Math.floor(s.lastSuccessAt / 1000) : 0),
      ),
      metric('icinga_monitoring_map_status_stale', 'gauge', '1 if viewers are shown stale status data.', one(s.stale)),
      metric(
        'icinga_monitoring_map_event_stream_connected',
        'gauge',
        "1 while Icinga's event stream is connected.",
        one(s.eventStreamConnected),
      ),
      metric('icinga_monitoring_map_icinga_requests_total', 'counter', 'Status requests to the Icinga API by result.', [
        { labels: { result: 'ok' }, value: s.icingaRequests.ok },
        { labels: { result: 'error' }, value: s.icingaRequests.error },
      ]),
      metric(
        'icinga_monitoring_map_icinga_request_seconds_total',
        'counter',
        'Total time spent in Icinga status requests.',
        one(Math.round(s.icingaRequestSecondsSum * 1000) / 1000),
      ),
      metric(
        'icinga_monitoring_map_icinga_events_total',
        'counter',
        'Object changes received from the event stream.',
        one(s.eventsReceived),
      ),
      metric('icinga_monitoring_map_viewers', 'gauge', 'Connected live views (SSE clients).', one(s.subscribers)),
      metric('icinga_monitoring_map_watched_maps', 'gauge', 'Maps with at least one live viewer.', one(s.watchedMaps)),
      metric(
        'icinga_monitoring_map_cached_objects',
        'gauge',
        'Icinga objects in the status cache.',
        one(s.cachedObjects),
      ),
    ].join('\n') + '\n'
  );
}
