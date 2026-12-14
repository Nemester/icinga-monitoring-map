import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ObjectStatus, StatusMeta } from '@icinga-monitoring-map/shared';
import { openDatabase, type Database } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { StatusService, type StatusSink } from '../src/services/StatusService.js';
import { RealIcingaService, EVENT_TYPES } from '../src/services/icinga/RealIcingaService.js';
import { MockIcingaService } from '../src/services/icinga/MockIcingaService.js';
import { host, IcingaStub, service } from './icingaStub.js';
import { sampleMap, silentLog } from './helpers.js';

/** Polls a condition until it holds (or fails after `ms`). */
async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

class Sink implements StatusSink {
  events: { event: string; data: unknown }[] = [];
  send(event: string, data: unknown) {
    this.events.push({ event, data });
  }
  comment() {}
  status(key: string): ObjectStatus | undefined {
    for (const e of [...this.events].reverse()) {
      const d = e.data as Record<string, ObjectStatus> & { statuses?: Record<string, ObjectStatus> };
      if (e.event === 'status' && d[key]) return d[key];
      if (e.event === 'snapshot' && d.statuses?.[key]) return d.statuses[key];
    }
    return undefined;
  }
  meta(): StatusMeta | undefined {
    return [...this.events].reverse().find((e) => e.event === 'meta')?.data as StatusMeta | undefined;
  }
}

function seed(stub: IcingaStub) {
  stub.objects = [
    host('proxy01', 0),
    host('backend01', 0),
    service('backend01', 'load', 0),
    service('proxy01', 'backend-http', 0),
    service('backend01', 'db-connection', 0),
    service('db01', 'disk', 0),
    host('db01', 0),
  ];
}

describe('Icinga event stream (/v1/events)', () => {
  const stub = new IcingaStub();
  let icinga: RealIcingaService;
  let db: Database;
  let maps: MapService;
  let status: StatusService;

  beforeAll(async () => stub.start());
  afterAll(async () => stub.stop());
  beforeEach(async () => {
    seed(stub);
    stub.eventsStatus = 200;
    stub.requests = [];
    icinga = new RealIcingaService(
      {
        url: stub.url,
        user: stub.user,
        password: stub.password,
        caFile: null,
        insecureTls: false,
        timeoutMs: 1000,
        eventAuthRetryMs: 200,
      },
      silentLog,
    );
    db = await openDatabase(':memory:');
    maps = new MapService(db.sequelize, db.models);
    // Long poll interval: anything that arrives fast must have come through the event stream.
    status = new StatusService(
      icinga,
      maps,
      { pollIntervalSec: 600, staleAfterSec: 1800, useEvents: true, eventsFallbackPollSec: 600, eventDebounceMs: 50 },
      silentLog,
    );
  });
  afterEach(async () => {
    status.stop();
    stub.closeEventStreams();
    await icinga.close();
    await db.close();
  });

  it('subscribes with a queue and the relevant event types', async () => {
    status.start();
    await until(() => stub.openEventStreams === 1);
    const req = stub.requests.find((r) => r.url === '/v1/events')!;
    expect(req.body!.queue).toMatch(/^icinga-monitoring-map-/);
    expect(req.body!.types).toEqual(EVENT_TYPES);
    expect(req.headers.authorization).toMatch(/^Basic /);
  });

  it('pushes a state change within about a second, without waiting for the poll (live meta)', async () => {
    const map = await maps.importMap(sampleMap());
    status.start();
    await until(() => stub.openEventStreams === 1);
    const sink = new Sink();
    await status.subscribe(map.id, sink);
    await until(() => sink.meta()?.live === true || status.meta().live);
    expect(sink.status('backend01!db-connection')?.state).toBe('ok');

    stub.set('backend01!db-connection', { state: 2, last_check_result: { output: 'Connection refused' } });
    const t0 = Date.now();
    stub.emit({ type: 'CheckResult', host: 'backend01', service: 'db-connection' });
    await until(() => sink.status('backend01!db-connection')?.state === 'critical', 2000);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(sink.status('backend01!db-connection')?.output).toBe('Connection refused');

    // includeServices aggregate (backend01!*) updates from a service event too.
    stub.set('backend01!load', { state: 1 });
    stub.emit({ type: 'StateChange', host: 'backend01', service: 'load' });
    await until(() => sink.status('backend01!*')?.state === 'critical'); // db-connection is still critical
    expect(status.meta()).toMatchObject({ live: true, stale: false });
  });

  it('ignores events for objects nobody is watching (no extra Icinga queries)', async () => {
    const map = await maps.importMap(sampleMap());
    status.start();
    await until(() => stub.openEventStreams === 1);
    await status.subscribe(map.id, new Sink());
    const before = stub.requests.filter((r) => r.url.startsWith('/v1/objects')).length;
    stub.emit({ type: 'CheckResult', host: 'unrelated', service: 'x' });
    stub.emit({ type: 'CheckResult', host: 'db01' }); // host db01 itself is not bound, only db01!disk
    await new Promise((r) => setTimeout(r, 200));
    expect(stub.requests.filter((r) => r.url.startsWith('/v1/objects')).length).toBe(before);
  });

  it('falls back to polling when the event permission is missing, and retries later', async () => {
    stub.eventsStatus = 403;
    const states: { connected: boolean; error?: string }[] = [];
    const unsub = icinga.subscribeEvents({ onEvent: () => {}, onState: (s) => states.push(s) });
    await until(() => states.length >= 1);
    expect(states[0]).toMatchObject({ connected: false });
    expect(states[0]!.error).toMatch(/events\/\*/);
    stub.eventsStatus = 200;
    await until(() => states.some((s) => s.connected), 3000);
    unsub();
  });

  it('reconnects after Icinga closes the stream', async () => {
    const states: boolean[] = [];
    const unsub = icinga.subscribeEvents({ onEvent: () => {}, onState: (s) => states.push(s.connected) });
    await until(() => stub.openEventStreams === 1);
    const n = stub.eventConnections;
    stub.closeEventStreams();
    await until(() => stub.eventConnections > n && stub.openEventStreams === 1, 4000);
    expect(states).toEqual([true, false, true]);
    unsub();
  });

  it('reconnects a stream that went silent (e.g. dropped by a firewall without FIN)', async () => {
    const quiet = new RealIcingaService(
      { url: stub.url, user: stub.user, password: stub.password, caFile: null, insecureTls: false, eventIdleMs: 300 },
      silentLog,
    );
    const unsub = quiet.subscribeEvents({ onEvent: () => {}, onState: () => {} });
    await until(() => stub.openEventStreams === 1);
    const n = stub.eventConnections;
    await until(() => stub.eventConnections >= n + 1, 3000); // no data for 300 ms → reconnect
    unsub();
    await quiet.close();
  });

  it('backs off when the stream is accepted but closed immediately (no reconnect storm)', async () => {
    stub.closeEventsImmediately = true;
    try {
      const n = stub.eventConnections;
      const unsub = icinga.subscribeEvents({ onEvent: () => {}, onState: () => {} });
      await new Promise((r) => setTimeout(r, 3300));
      unsub();
      // Attempts at ~0 s, 1 s, 3 s. Resetting the backoff on each connect would give 4+.
      expect(stub.eventConnections - n).toBeLessThanOrEqual(3);
    } finally {
      stub.closeEventsImmediately = false;
    }
  });

  it('uses the full poll only as a safety net while the stream is connected', async () => {
    const map = await maps.importMap(sampleMap());
    status.start();
    await until(() => stub.openEventStreams === 1);
    await status.subscribe(map.id, new Sink());
    await until(() => status.meta().live);
    await status.poll(); // catch-up poll after connecting
    const count = () => stub.requests.filter((r) => r.url.startsWith('/v1/objects')).length;
    const before = count();
    await status.poll();
    await status.poll();
    expect(count()).toBe(before);
    await status.poll(true); // forced (e.g. refresh) still polls
    expect(count()).toBeGreaterThan(before);
  });
});

describe('mock provider events', () => {
  it('flips are pushed without waiting for the poll', async () => {
    const db = await openDatabase(':memory:');
    const maps = new MapService(db.sequelize, db.models);
    let r = 0;
    // Deterministic "random": always picks the first candidate and makes it critical.
    const seq = [0, 0, 0.9];
    const mock = new MockIcingaService({ flipIntervalSec: 3600, random: () => seq[r++ % seq.length]! });
    const status = new StatusService(
      mock,
      maps,
      { pollIntervalSec: 600, staleAfterSec: 1800, useEvents: true, eventDebounceMs: 10 },
      silentLog,
    );
    status.start();
    const map = await maps.importMap(
      sampleMap({
        nodes: [
          {
            id: crypto.randomUUID(),
            kind: 'object',
            label: 'p',
            position: { x: 0, y: 0 },
            binding: { kind: 'service', host: 'proxy01', service: 'ping' },
          },
        ],
        edges: [],
      }),
    );
    const sink = new Sink();
    await status.subscribe(map.id, sink);
    expect(sink.status('proxy01!ping')?.state).toBe('ok');
    mock.flip(); // first unpinned service is proxy01!ping
    await until(() => sink.status('proxy01!ping')?.state === 'critical', 1000);
    status.stop();
    await db.close();
  });
});
