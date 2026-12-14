import { APP_VERSION } from '../src/version.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Services } from '../src/container.js';
import { formatMetrics } from '../src/services/metrics.js';
import type { StatusStats } from '../src/services/StatusService.js';
import type { IcingaService } from '../src/services/icinga/IcingaService.js';
import { sampleMap, testApp } from './helpers.js';

const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

/** Parses "name{labels} value" lines into a map (comments skipped). */
function parse(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const i = line.lastIndexOf(' ');
    out.set(line.slice(0, i), Number(line.slice(i + 1)));
  }
  return out;
}

const stats = (patch: Partial<StatusStats> = {}): StatusStats => ({
  icingaRequests: { ok: 0, error: 0 },
  icingaRequestSecondsSum: 0,
  eventsReceived: 0,
  eventStreamConnected: false,
  lastSuccessAt: null,
  stale: false,
  providerOk: false,
  watchedMaps: 0,
  subscribers: 0,
  cachedObjects: 0,
  ...patch,
});

describe('formatMetrics', () => {
  it('writes HELP/TYPE headers and one sample per value', () => {
    const text = formatMetrics({ version: '1.2.3', mode: 'real', maps: 4, status: stats(), uptimeSeconds: 12.6 });
    expect(text).toContain('# TYPE icinga_monitoring_map_icinga_requests_total counter');
    expect(text).toContain('# HELP icinga_monitoring_map_maps Number of stored maps.');
    expect(text.endsWith('\n')).toBe(true);
    const m = parse(text);
    expect(m.get('icinga_monitoring_map_info{version="1.2.3",mode="real"}')).toBe(1);
    expect(m.get('icinga_monitoring_map_maps')).toBe(4);
    expect(m.get('icinga_monitoring_map_uptime_seconds')).toBe(13);
    expect(m.get('icinga_monitoring_map_icinga_last_success_timestamp_seconds')).toBe(0);
  });

  it('converts booleans and timestamps, and escapes label values', () => {
    const m = parse(
      formatMetrics({
        version: 'a"b\\c',
        mode: 'mock',
        maps: 0,
        uptimeSeconds: 0,
        status: stats({
          providerOk: true,
          stale: true,
          eventStreamConnected: true,
          lastSuccessAt: 1_700_000_000_999,
          icingaRequests: { ok: 7, error: 2 },
          icingaRequestSecondsSum: 1.23456,
        }),
      }),
    );
    expect(m.get('icinga_monitoring_map_info{version="a\\"b\\\\c",mode="mock"}')).toBe(1);
    expect(m.get('icinga_monitoring_map_icinga_up')).toBe(1);
    expect(m.get('icinga_monitoring_map_status_stale')).toBe(1);
    expect(m.get('icinga_monitoring_map_event_stream_connected')).toBe(1);
    expect(m.get('icinga_monitoring_map_icinga_last_success_timestamp_seconds')).toBe(1_700_000_000);
    expect(m.get('icinga_monitoring_map_icinga_requests_total{result="ok"}')).toBe(7);
    expect(m.get('icinga_monitoring_map_icinga_requests_total{result="error"}')).toBe(2);
    expect(m.get('icinga_monitoring_map_icinga_request_seconds_total')).toBe(1.235);
  });
});

describe('GET /api/metrics', () => {
  let app: Express;
  let services: Services;

  beforeAll(async () => {
    ({ app, services } = await testApp());
  });
  afterAll(async () => services.db.close());

  it('reports maps, Icinga requests and live viewers in Prometheus text format', async () => {
    const before = parse((await request(app).get('/api/metrics').expect(200)).text);
    const map = (await request(app).post('/api/maps').send(sampleMap()).expect(201)).body;
    await request(app).get(`/api/maps/${map.id}/status`).expect(200);

    const r = await request(app).get('/api/metrics').expect(200);
    expect(r.headers['content-type']).toMatch(/^text\/plain; version=0\.0\.4/);
    expect(r.headers['cache-control']).toBe('no-store');
    const m = parse(r.text);
    expect(m.get('icinga_monitoring_map_maps')).toBe(before.get('icinga_monitoring_map_maps')! + 1);
    expect(m.get(`icinga_monitoring_map_info{version="${APP_VERSION}",mode="mock"}`)).toBe(1);
    expect(m.get('icinga_monitoring_map_icinga_requests_total{result="ok"}')).toBeGreaterThan(
      before.get('icinga_monitoring_map_icinga_requests_total{result="ok"}')!,
    );
    expect(m.get('icinga_monitoring_map_icinga_up')).toBe(1);
    expect(m.get('icinga_monitoring_map_cached_objects')).toBeGreaterThan(0);
    expect(m.get('icinga_monitoring_map_viewers')).toBe(0);
  });
});

describe('GET /api/metrics with AUTH_MODE=basic', () => {
  let app: Express;
  let services: Services;

  beforeAll(async () => {
    ({ app, services } = await testApp({
      AUTH_MODE: 'basic',
      EDITOR_USER: 'ed',
      EDITOR_PASSWORD: 'ed-pass',
      VIEWER_USER: 'vi',
      VIEWER_PASSWORD: 'vi-pass',
    }));
  });
  afterAll(async () => services.db.close());

  it('needs a login (viewer is enough), so Prometheus scrapes with basic_auth', async () => {
    await request(app).get('/api/metrics').expect(401);
    await request(app).get('/api/metrics').set('Authorization', basic('vi', 'vi-pass')).expect(200);
  });
});

describe('GET /api/metrics when Icinga fails', () => {
  it('counts failed requests and reports Icinga as down', async () => {
    const failing: IcingaService = {
      fetchStatuses: () => Promise.reject(new Error('ECONNREFUSED')),
      listHosts: () => Promise.resolve([]),
      listServices: () => Promise.resolve([]),
      healthCheck: () => Promise.resolve({ ok: false, error: 'ECONNREFUSED' }),
    };
    const { app, services } = await testApp({}, failing);
    try {
      const map = (await request(app).post('/api/maps').send(sampleMap()).expect(201)).body;
      await request(app).get(`/api/maps/${map.id}/status`).expect(200);
      const m = parse((await request(app).get('/api/metrics').expect(200)).text);
      expect(m.get('icinga_monitoring_map_icinga_requests_total{result="error"}')).toBe(1);
      expect(m.get('icinga_monitoring_map_icinga_up')).toBe(0);
      expect(m.get('icinga_monitoring_map_status_stale')).toBe(1);
    } finally {
      await services.db.close();
    }
  });
});
