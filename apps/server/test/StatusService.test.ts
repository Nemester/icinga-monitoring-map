import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NameEntry, ObjectStatus, ProviderHealth, StatusRequest } from '@icinga-monitoring-map/shared';
import { openDatabase, type Database } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { StatusService, type StatusSink } from '../src/services/StatusService.js';
import type { IcingaService } from '../src/services/icinga/IcingaService.js';
import { sampleMap, silentLog } from './helpers.js';

/** Fake provider: statuses are set by the test; can be made to fail. */
class FakeIcinga implements IcingaService {
  statuses = new Map<string, ObjectStatus>();
  failing = false;
  calls: StatusRequest[] = [];
  set(key: string, state: ObjectStatus['state'], extra: Partial<ObjectStatus> = {}) {
    this.statuses.set(key, {
      key,
      state,
      hard: true,
      handled: false,
      acknowledged: false,
      inDowntime: false,
      ...extra,
    });
  }
  async fetchStatuses(req: StatusRequest) {
    this.calls.push(req);
    if (this.failing) throw new Error('ECONNREFUSED');
    return [...this.statuses.values()].filter(
      (s) =>
        req.hosts.includes(s.key) ||
        req.services.includes(s.key) ||
        req.hostsWithServices.some((h) => s.key.startsWith(`${h}!`) || s.key === h),
    );
  }
  async listHosts(): Promise<NameEntry[]> {
    return [];
  }
  async listServices(): Promise<NameEntry[]> {
    return [];
  }
  async healthCheck(): Promise<ProviderHealth> {
    return { ok: true, version: 'fake' };
  }
}

class RecordingSink implements StatusSink {
  events: { event: string; data: unknown }[] = [];
  send(event: string, data: unknown) {
    this.events.push({ event, data });
  }
  comment() {}
  last(event: string) {
    return [...this.events].reverse().find((e) => e.event === event)?.data as Record<string, ObjectStatus> | undefined;
  }
}

describe('StatusService', () => {
  let db: Database;
  let maps: MapService;
  let icinga: FakeIcinga;
  let status: StatusService;
  let clock: number;
  let mapId: string;

  beforeEach(async () => {
    db = await openDatabase(':memory:');
    maps = new MapService(db.sequelize, db.models);
    icinga = new FakeIcinga();
    icinga.set('proxy01', 'ok');
    icinga.set('backend01', 'ok');
    icinga.set('backend01!load', 'warning');
    icinga.set('db01!disk', 'ok');
    icinga.set('proxy01!backend-http', 'ok');
    // backend01!db-connection deliberately missing → notfound
    clock = 1_000_000;
    status = new StatusService(icinga, maps, { pollIntervalSec: 15, staleAfterSec: 45, now: () => clock }, silentLog);
    mapId = (await maps.importMap(sampleMap())).id;
  });
  afterEach(async () => {
    status.stop();
    await db.close();
  });

  it('sends a full snapshot on connect, with includeServices aggregation and notfound', async () => {
    const sink = new RecordingSink();
    await status.subscribe(mapId, sink);
    const snap = sink.events[0]!;
    expect(snap.event).toBe('snapshot');
    const statuses = (snap.data as { statuses: Record<string, ObjectStatus> }).statuses;
    expect(statuses['proxy01']!.state).toBe('ok');
    expect(statuses['backend01!*']!.state).toBe('warning');
    expect(statuses['backend01!db-connection']!.state).toBe('notfound');
    expect(Object.keys(statuses).sort()).toEqual(
      ['backend01!*', 'backend01!db-connection', 'db01!disk', 'proxy01', 'proxy01!backend-http'].sort(),
    );
  });

  it('pushes only changed keys after a poll', async () => {
    const sink = new RecordingSink();
    await status.subscribe(mapId, sink);
    icinga.set('proxy01!backend-http', 'critical');
    clock += 15_000;
    await status.poll();
    const changes = sink.last('status')!;
    expect(Object.keys(changes)).toEqual(['proxy01!backend-http']);
    expect(changes['proxy01!backend-http']!.state).toBe('critical');
    expect(sink.last('meta')).toMatchObject({ stale: false, lastError: null });

    // No change → no status event.
    const before = sink.events.filter((e) => e.event === 'status').length;
    clock += 15_000;
    await status.poll();
    expect(sink.events.filter((e) => e.event === 'status').length).toBe(before);
  });

  it('uses one shared poll for many subscribers; pauses without subscribers', async () => {
    const sinks = Array.from({ length: 50 }, () => new RecordingSink());
    const unsubs = [];
    for (const s of sinks) unsubs.push(await status.subscribe(mapId, s));
    icinga.calls = [];
    clock += 15_000;
    await status.poll();
    expect(icinga.calls).toHaveLength(1);
    for (const u of unsubs) u();
    icinga.calls = [];
    await status.poll();
    expect(icinga.calls).toHaveLength(0);
  });

  it('keeps last statuses on error and marks them stale after STALE_AFTER_SEC, then recovers', async () => {
    const sink = new RecordingSink();
    await status.subscribe(mapId, sink);
    icinga.failing = true;
    clock += 15_000;
    await status.poll();
    expect(sink.last('meta')).toMatchObject({ stale: false, lastError: 'ECONNREFUSED' });

    clock += 40_000; // > 45 s since last success
    await status.poll();
    expect(sink.last('meta')).toMatchObject({ stale: true });
    expect(sink.last('status')!['proxy01']!.state).toBe('stale');

    icinga.failing = false;
    clock += 15_000;
    await status.poll();
    expect(sink.last('meta')).toMatchObject({ stale: false, lastError: null });
    expect(sink.last('status')!['proxy01']!.state).toBe('ok');
  });

  it('computes worst state per map', async () => {
    const empty = (await maps.create({ name: 'empty' })).id;
    const worst = await status.worstStates(await maps.allBindings());
    expect(worst.get(mapId)).toBe('warning');
    expect(worst.get(empty)).toBe('unbound');
  });

  it('answers ad-hoc binding queries for the editor', async () => {
    const snap = await status.query([
      { kind: 'host', host: 'backend01' },
      { kind: 'service', host: 'nope', service: 'x' },
      { kind: 'none' },
    ]);
    expect(snap.statuses['backend01']!.state).toBe('ok');
    expect(snap.statuses['nope!x']!.state).toBe('notfound');
  });
});
