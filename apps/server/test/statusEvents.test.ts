import { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import type { NameEntry, ObjectStatus, ProviderHealth, StatusMeta, StatusRequest } from '@icinga-monitoring-map/shared';
import { openDatabase, type Database } from '../src/db.js';
import { MapService } from '../src/services/MapService.js';
import { StatusService, type StatusSink } from '../src/services/StatusService.js';
import type { EventHandlers, IcingaService } from '../src/services/icinga/IcingaService.js';
import { eventObjectKey } from '../src/services/icinga/RealIcingaService.js';
import { sampleMap, silentLog } from './helpers.js';

/**
 * Regression tests for the code review of the event-stream feature. A fake
 * provider gives full control over events, response timing and the clock.
 */
class ControlledIcinga implements IcingaService {
  statuses = new Map<string, ObjectStatus>();
  handlers: EventHandlers | null = null;
  calls: StatusRequest[] = [];
  failing = false;
  /** When set, fetches wait for this promise before answering (with the state at call time). */
  gate: Promise<void> | null = null;

  set(key: string, state: ObjectStatus['state']) {
    this.statuses.set(key, { key, state, hard: true, handled: false, acknowledged: false, inDowntime: false });
  }
  async fetchStatuses(req: StatusRequest): Promise<ObjectStatus[]> {
    this.calls.push(req);
    if (this.failing) throw new Error('Icinga down');
    const snapshot = [...this.statuses.values()]
      .filter(
        (s) =>
          req.hosts.includes(s.key) ||
          req.services.includes(s.key) ||
          req.hostsWithServices.some((h) => s.key === h || s.key.startsWith(`${h}!`)),
      )
      .map((s) => ({ ...s }));
    if (this.gate) await this.gate;
    return snapshot;
  }
  async listHosts(): Promise<NameEntry[]> {
    return [];
  }
  async listServices(): Promise<NameEntry[]> {
    return [];
  }
  async healthCheck(): Promise<ProviderHealth> {
    return { ok: true };
  }
  subscribeEvents(h: EventHandlers): () => void {
    this.handlers = h;
    return () => {
      this.handlers = null;
    };
  }
}

class Sink implements StatusSink {
  events: { event: string; data: unknown }[] = [];
  send(event: string, data: unknown) {
    this.events.push({ event, data });
  }
  comment() {}
  meta(): StatusMeta | undefined {
    return [...this.events].reverse().find((e) => e.event === 'meta')?.data as StatusMeta | undefined;
  }
  latest(key: string): ObjectStatus | undefined {
    for (const e of [...this.events].reverse()) {
      const d = e.data as Record<string, ObjectStatus> & { statuses?: Record<string, ObjectStatus> };
      if (e.event === 'status' && d[key]) return d[key];
      if (e.event === 'snapshot' && d.statuses?.[key]) return d.statuses[key];
    }
    return undefined;
  }
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function oneNodeMap(
  binding:
    { kind: 'host'; host: string; includeServices?: boolean } | { kind: 'service'; host: string; service: string },
) {
  return sampleMap({
    nodes: [{ id: randomUUID(), kind: 'object', label: 'n', position: { x: 0, y: 0 }, binding }],
    edges: [],
  });
}

describe('StatusService with an event stream (review regressions)', () => {
  let db: Database;
  let maps: MapService;
  let icinga: ControlledIcinga;
  let status: StatusService;
  let clock: number;

  const make = (log = silentLog) =>
    new StatusService(
      icinga,
      maps,
      {
        pollIntervalSec: 15,
        staleAfterSec: 45,
        useEvents: true,
        eventsFallbackPollSec: 300,
        eventDebounceMs: 5,
        catchUpMinIntervalMs: 10_000,
        now: () => clock,
      },
      log,
    );

  beforeEach(async () => {
    db = await openDatabase(':memory:');
    maps = new MapService(db.sequelize, db.models);
    icinga = new ControlledIcinga();
    for (const k of ['a1', 'b1', 'web', 'web!http', 'web!disk']) icinga.set(k, 'ok');
    clock = 1_000_000;
    status = make();
  });
  afterEach(async () => {
    status.stop();
    await db.close();
  });

  it('#1 objects nobody watches are re-fetched after the poll interval even while events keep flowing', async () => {
    const mapA = await maps.importMap(oneNodeMap({ kind: 'host', host: 'a1' }));
    const mapB = await maps.importMap(oneNodeMap({ kind: 'host', host: 'b1' }));
    status.start();
    icinga.handlers!.onState({ connected: true });
    await status.subscribe(mapA.id, new Sink());
    expect((await status.worstStates(await maps.allBindings())).get(mapB.id)).toBe('ok');

    icinga.set('b1', 'critical'); // only on map B, nobody viewing it
    clock += 20_000;
    icinga.set('a1', 'warning');
    icinga.handlers!.onEvent(['a1']); // event traffic for map A keeps lastSuccessAt fresh
    await tick();
    expect((await status.worstStates(await maps.allBindings())).get(mapB.id)).toBe('critical');
  });

  it('#9 an older full-poll response does not overwrite a newer event update', async () => {
    const map = await maps.importMap(oneNodeMap({ kind: 'service', host: 'web', service: 'http' }));
    status.start();
    icinga.handlers!.onState({ connected: true });
    const sink = new Sink();
    await status.subscribe(map.id, sink);

    let release!: () => void;
    icinga.gate = new Promise<void>((r) => (release = r));
    const slowPoll = status.poll(true); // request issued now, answers "ok" later
    await tick(5);
    icinga.gate = null;
    icinga.set('web!http', 'critical');
    icinga.handlers!.onEvent(['web!http']);
    await tick();
    expect(sink.latest('web!http')?.state).toBe('critical');
    release();
    await slowPoll;
    expect(sink.latest('web!http')?.state).toBe('critical');
    expect((await status.query([{ kind: 'service', host: 'web', service: 'http' }])).statuses['web!http']!.state).toBe(
      'critical',
    );
  });

  it('#10 a host-only event updates a host bound with includeServices', async () => {
    const map = await maps.importMap(oneNodeMap({ kind: 'host', host: 'web', includeServices: true }));
    status.start();
    icinga.handlers!.onState({ connected: true });
    const sink = new Sink();
    await status.subscribe(map.id, sink);
    await tick(); // let the catch-up poll after connecting finish before counting
    icinga.set('web', 'critical');
    icinga.calls = [];
    icinga.handlers!.onEvent(['web']);
    await tick();
    expect(icinga.calls).toHaveLength(1);
    expect(sink.latest('web!*')?.state).toBe('critical');
  });

  it('#6 a failing event-driven fetch reaches clients as meta right away', async () => {
    const map = await maps.importMap(oneNodeMap({ kind: 'host', host: 'a1' }));
    status.start();
    icinga.handlers!.onState({ connected: true });
    const sink = new Sink();
    await status.subscribe(map.id, sink);
    icinga.failing = true;
    icinga.handlers!.onEvent(['a1']);
    await tick();
    expect(sink.meta()?.lastError).toBe('Icinga down');
  });

  it('#4 a flapping stream does not cause a poll storm (catch-up is rate-limited)', async () => {
    const map = await maps.importMap(oneNodeMap({ kind: 'host', host: 'a1' }));
    status.start();
    await status.subscribe(map.id, new Sink());
    icinga.calls = [];
    // Connect, get closed right away, reconnect … spread over time like a real flapping stream.
    for (let i = 0; i < 8; i++) {
      icinga.handlers!.onState({ connected: true });
      await tick(15);
      icinga.handlers!.onState({ connected: false, error: 'closed' });
      await tick(15);
    }
    expect(icinga.calls.length).toBeLessThanOrEqual(1);
  });

  it('#5 logs the reason when the very first connection attempt fails', async () => {
    const lines: string[] = [];
    const log = pino(
      { level: 'info' },
      new Writable({
        write(c, _e, cb) {
          lines.push(c.toString());
          cb();
        },
      }),
    );
    status = make(log);
    status.start();
    icinga.handlers!.onState({ connected: false, error: 'not permitted (403); grant events/*' });
    icinga.handlers!.onState({ connected: false, error: 'not permitted (403); grant events/*' });
    const warnings = lines.filter((l) => l.includes('grant events/*'));
    expect(warnings).toHaveLength(1);
  });
});

describe('eventObjectKey (#2)', () => {
  it('reads host/service from check results, state changes and acknowledgements', () => {
    expect(eventObjectKey('{"type":"CheckResult","host":"web","service":"http"}')).toBe('web!http');
    expect(eventObjectKey('{"type":"StateChange","host":"web"}')).toBe('web');
    expect(eventObjectKey('{"type":"AcknowledgementSet","host":"db","service":"disk"}')).toBe('db!disk');
  });

  it('reads the object of downtime events from the downtime attributes', () => {
    expect(eventObjectKey('{"type":"DowntimeStarted","downtime":{"host_name":"web","service_name":"http"}}')).toBe(
      'web!http',
    );
    expect(eventObjectKey('{"type":"DowntimeRemoved","downtime":{"host_name":"web","service_name":""}}')).toBe('web');
  });

  it('ignores malformed lines', () => {
    expect(eventObjectKey('not json')).toBeNull();
    expect(eventObjectKey('null')).toBeNull();
    expect(eventObjectKey('{"type":"CheckResult"}')).toBeNull();
    expect(eventObjectKey('{"host":42}')).toBeNull();
  });
});
