import {
  bindingKeys,
  collectBindings,
  errorMessage,
  resolveStatuses,
  sameStatus,
  worstState,
  type IcingaBinding,
  type NormalisedState,
  type ObjectStatus,
  type ProviderHealth,
  type StatusMap,
  type StatusMeta,
  type StatusRequest,
  type StatusSnapshot,
} from '@icinga-monitoring-map/shared';
import type { Logger } from 'pino';
import type { IcingaService } from './icinga/IcingaService.js';
import type { MapService } from './MapService.js';

/** A connected SSE client. The controller adapts an HTTP response to this. */
export interface StatusSink {
  send(event: 'snapshot' | 'status' | 'meta' | 'mapchanged' | 'error', data: unknown): void;
  comment(text: string): void;
}

export interface StatusOptions {
  pollIntervalSec: number;
  staleAfterSec: number;
  heartbeatSec?: number;
  now?: () => number;
  /** Subscribe to the provider's event stream, if it has one. */
  useEvents?: boolean;
  /** Full poll interval while the event stream is connected (safety net). */
  eventsFallbackPollSec?: number;
  /** Delay to batch events before re-fetching the affected objects. */
  eventDebounceMs?: number;
  /** Minimum time between catch-up polls after the event stream (re)connects. */
  catchUpMinIntervalMs?: number;
}

interface Subscription {
  sinks: Set<StatusSink>;
  bindings: IcingaBinding[];
  keys: string[];
  lastSent: StatusMap;
}

/** What current viewers watch, precomputed for the event path. */
interface Watched {
  /** True for object keys ("host" / "host!service") that some viewer needs. */
  covers: (key: string) => boolean;
  /** Request items ("h:…", "s:…", "a:…") being watched. */
  items: Set<string>;
}

/** Counters and gauges for GET /api/metrics (D-39). */
export interface StatusStats {
  icingaRequests: { ok: number; error: number };
  icingaRequestSecondsSum: number;
  eventsReceived: number;
  eventStreamConnected: boolean;
  lastSuccessAt: number | null;
  stale: boolean;
  providerOk: boolean;
  watchedMaps: number;
  subscribers: number;
  cachedObjects: number;
}

const EMPTY_WATCHED: Watched = { covers: () => false, items: new Set() };

/**
 * Runs the single shared poller, holds the status cache in memory, applies
 * stale logic and pushes changes to SSE subscribers. With an
 * event stream (D-28), events trigger targeted re-fetches and the full poll
 * becomes a safety net.
 */
export class StatusService {
  /** Raw statuses by object key ("host" / "host!service"). */
  private cache = new Map<string, ObjectStatus>();
  /**
   * Request sequence that produced each cache entry (or its removal). An older
   * response never overwrites newer data, e.g. a slow full poll vs. an event.
   */
  private keySeq = new Map<string, number>();
  private seq = 0;
  /** When each request item ("h:<host>", "s:<key>", "a:<host>") was last fetched. */
  private coveredAt = new Map<string, number>();
  private lastSuccessAt: number | null = null;
  private lastError: string | null = null;
  private health: ProviderHealth = { ok: false, error: 'not polled yet' };
  private version: string | undefined;
  private readonly subs = new Map<string, Subscription>();
  private watched: Watched = EMPTY_WATCHED;
  private pollTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private polling: Promise<void> | null = null;
  private readonly now: () => number;
  private eventsConnected = false;
  private lastEventError: string | null = null;
  private unsubscribeEvents: (() => void) | null = null;
  private pendingEventKeys = new Set<string>();
  private eventTimer: NodeJS.Timeout | null = null;
  private catchUpTimer: NodeJS.Timeout | null = null;
  private lastFullPollAt: number | null = null;
  private readonly counters = { ok: 0, error: 0, seconds: 0, events: 0 };

  constructor(
    private readonly icinga: IcingaService,
    private readonly maps: MapService,
    private readonly opts: StatusOptions,
    private readonly log: Logger,
  ) {
    this.now = opts.now ?? Date.now;
  }

  start(): void {
    if (this.pollTimer) return;
    void this.refreshHealth();
    this.pollTimer = setInterval(() => void this.poll(), this.opts.pollIntervalSec * 1000);
    this.heartbeatTimer = setInterval(() => this.heartbeat(), (this.opts.heartbeatSec ?? 25) * 1000);
    this.pollTimer.unref();
    this.heartbeatTimer.unref();
    if (this.opts.useEvents && this.icinga.subscribeEvents) {
      this.unsubscribeEvents = this.icinga.subscribeEvents({
        onEvent: (keys) => this.onEvents(keys),
        onState: ({ connected, error }) => this.onEventState(connected, error),
      });
    }
  }

  stop(): void {
    for (const t of [this.pollTimer, this.heartbeatTimer]) if (t) clearInterval(t);
    for (const t of [this.eventTimer, this.catchUpTimer]) if (t) clearTimeout(t);
    this.pollTimer = this.heartbeatTimer = this.eventTimer = this.catchUpTimer = null;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.eventsConnected = false;
  }

  stats(): StatusStats {
    return {
      icingaRequests: { ok: this.counters.ok, error: this.counters.error },
      icingaRequestSecondsSum: this.counters.seconds,
      eventsReceived: this.counters.events,
      eventStreamConnected: this.eventsConnected,
      lastSuccessAt: this.lastSuccessAt,
      stale: this.isStale(),
      providerOk: this.health.ok,
      watchedMaps: this.subs.size,
      subscribers: this.subscriberCount(),
      cachedObjects: this.cache.size,
    };
  }

  private subscriberCount(): number {
    let n = 0;
    for (const s of this.subs.values()) n += s.sinks.size;
    return n;
  }

  /** Registers an SSE client for a map, sends the snapshot, returns the unsubscribe function. */
  async subscribe(mapId: string, sink: StatusSink): Promise<() => void> {
    const bindings = await this.maps.getBindings(mapId);
    // Fetch before registering: only objects already being watched are kept fresh by events (D-29).
    await this.ensureCovered(bindings);
    let sub = this.subs.get(mapId);
    if (!sub) {
      sub = { sinks: new Set(), bindings, keys: bindingKeys(bindings), lastSent: {} };
      this.subs.set(mapId, sub);
      this.updateWatched();
    }
    sub.sinks.add(sink);
    const statuses = this.effective(sub.keys);
    sub.lastSent = { ...sub.lastSent, ...statuses };
    sink.send('snapshot', { statuses, meta: this.meta() } satisfies StatusSnapshot);
    return () => {
      const s = this.subs.get(mapId);
      if (!s) return;
      s.sinks.delete(sink);
      if (s.sinks.size === 0) {
        this.subs.delete(mapId);
        this.updateWatched();
      }
    };
  }

  /** GET /api/maps/:id/status */
  async snapshot(mapId: string): Promise<StatusSnapshot> {
    return this.query(await this.maps.getBindings(mapId));
  }

  /** Status for arbitrary bindings (editor live preview, D-6). */
  async query(bindings: IcingaBinding[]): Promise<StatusSnapshot> {
    await this.ensureCovered(bindings);
    return { statuses: this.effective(bindingKeys(bindings)), meta: this.meta() };
  }

  /** Worst state per map (list badge). */
  async worstStates(bindingsByMap: Map<string, IcingaBinding[]>): Promise<Map<string, NormalisedState>> {
    await this.ensureCovered([...bindingsByMap.values()].flat());
    const out = new Map<string, NormalisedState>();
    for (const [id, bindings] of bindingsByMap) {
      const statuses = this.effective(bindingKeys(bindings));
      out.set(id, worstState(Object.values(statuses).map((s) => s.state)));
    }
    return out;
  }

  /** Called after a map is saved or deleted: refresh its keys and tell open views. */
  async mapChanged(mapId: string, deleted = false): Promise<void> {
    const sub = this.subs.get(mapId);
    if (!sub) return;
    if (!deleted) {
      const bindings = await this.maps.getBindings(mapId);
      await this.ensureCovered(bindings);
      sub.bindings = bindings;
      sub.keys = bindingKeys(bindings);
      this.updateWatched();
    }
    for (const sink of sub.sinks) sink.send('mapchanged', { mapId, deleted });
    if (!deleted) this.pushChanges();
  }

  meta(): StatusMeta {
    return {
      lastSuccessAt: this.lastSuccessAt ? new Date(this.lastSuccessAt).toISOString() : null,
      lastError: this.lastError,
      stale: this.isStale(),
      provider: this.health,
      pollIntervalSec: this.opts.pollIntervalSec,
      live: this.eventsConnected,
    };
  }

  /** Forgets cache freshness (so the next read re-fetches) and polls now. */
  async refresh(): Promise<void> {
    this.coveredAt.clear();
    await this.poll(true);
  }

  /** One poll cycle over the union of all subscribed maps. No-op without subscribers. */
  poll(force = false): Promise<void> {
    if (this.polling) return this.polling;
    this.polling = this.doPoll(force).finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  // --- event stream ----------------------------------------------------------

  private onEventState(connected: boolean, error?: string): void {
    const changed = connected !== this.eventsConnected;
    this.eventsConnected = connected;
    if (connected) {
      this.lastEventError = null;
      if (changed) this.log.info('Icinga event stream connected: live updates');
    } else if (error && error !== this.lastEventError) {
      // Log each new reason once, also when the very first attempt fails.
      this.lastEventError = error;
      this.log.warn({ err: error }, 'Icinga event stream unavailable: polling instead');
    }
    if (!changed) return;
    this.broadcastMeta();
    // Events may have been missed while disconnected.
    if (connected) this.scheduleCatchUp();
  }

  /** Full poll after (re)connecting, rate-limited so a flapping stream cannot cause a poll storm. */
  private scheduleCatchUp(): void {
    if (this.catchUpTimer) return;
    const minGap = this.opts.catchUpMinIntervalMs ?? 10_000;
    const since = this.lastFullPollAt === null ? Infinity : this.now() - this.lastFullPollAt;
    const delay = since >= minGap ? 0 : minGap - since;
    this.catchUpTimer = setTimeout(() => {
      this.catchUpTimer = null;
      void this.refresh();
    }, delay);
    this.catchUpTimer.unref();
  }

  /** Collects affected keys that someone is watching, then fetches just those (batched). */
  private onEvents(keys: string[]): void {
    this.counters.events += keys.length;
    if (this.subs.size === 0) return;
    for (const k of keys) if (this.watched.covers(k)) this.pendingEventKeys.add(k);
    if (this.pendingEventKeys.size === 0 || this.eventTimer) return;
    this.eventTimer = setTimeout(() => {
      this.eventTimer = null;
      void this.flushEvents();
    }, this.opts.eventDebounceMs ?? 250);
    this.eventTimer.unref();
  }

  private async flushEvents(): Promise<void> {
    const keys = new Set(this.pendingEventKeys);
    this.pendingEventKeys.clear();
    const req: StatusRequest = {
      hosts: [...keys].filter((k) => !k.includes('!')),
      services: [...keys].filter((k) => k.includes('!')),
      hostsWithServices: [],
    };
    const seq = ++this.seq;
    try {
      const result = await this.timedFetch(req);
      this.apply(seq, result, (k) => keys.has(k), false);
      const at = this.now();
      for (const i of requestItems(req)) this.coveredAt.set(i, at);
      this.markSuccess();
      this.pushChanges();
    } catch (err) {
      this.markError(err);
      this.broadcastMeta();
    }
  }

  private updateWatched(): void {
    const req = collectBindings([...this.subs.values()].flatMap((s) => s.bindings));
    this.watched = { covers: coverageOf(req), items: new Set(requestItems(req)) };
  }

  // --- polling -----------------------------------------------------------------

  private async doPoll(force: boolean): Promise<void> {
    if (this.subs.size === 0) return;
    // With a live event stream, a full poll is only a periodic safety net.
    const fallbackMs = (this.opts.eventsFallbackPollSec ?? 300) * 1000;
    if (
      !force &&
      this.eventsConnected &&
      this.lastFullPollAt !== null &&
      this.now() - this.lastFullPollAt < fallbackMs
    ) {
      this.pushChanges();
      this.broadcastMeta();
      return;
    }
    for (const [mapId, sub] of [...this.subs]) {
      try {
        sub.bindings = await this.maps.getBindings(mapId);
        sub.keys = bindingKeys(sub.bindings);
      } catch {
        // Map deleted while viewed; mapChanged() informs clients.
      }
    }
    this.updateWatched();
    const all = [...this.subs.values()].flatMap((s) => s.bindings);
    if (await this.fetch(all, true)) this.lastFullPollAt = this.now();
    this.pushChanges();
    this.broadcastMeta();
  }

  /** Fetches anything not fetched recently (or not kept fresh by events). */
  private async ensureCovered(bindings: IcingaBinding[]): Promise<void> {
    const items = requestItems(collectBindings(bindings));
    const now = this.now();
    const pollMs = this.opts.pollIntervalSec * 1000;
    const fresh = items.every((i) => {
      const at = this.coveredAt.get(i);
      if (at === undefined) return false;
      return now - at < pollMs || (this.eventsConnected && this.watched.items.has(i));
    });
    if (!fresh) await this.fetch(bindings, false);
  }

  /** Fetches the given bindings; `replace` swaps the whole cache (full poll). Returns true on success. */
  private async fetch(bindings: IcingaBinding[], replace: boolean): Promise<boolean> {
    const req = collectBindings(bindings);
    const items = requestItems(req);
    const seq = ++this.seq;
    try {
      const result = items.length === 0 ? [] : await this.timedFetch(req);
      this.apply(seq, result, coverageOf(req), replace);
      const at = this.now();
      if (replace) this.coveredAt = new Map();
      for (const i of items) this.coveredAt.set(i, at);
      this.markSuccess();
      return true;
    } catch (err) {
      this.markError(err);
      return false;
    }
  }

  /** fetchStatuses with request counters and duration for the metrics endpoint. */
  private async timedFetch(req: StatusRequest): Promise<ObjectStatus[]> {
    const started = performance.now();
    try {
      const result = await this.icinga.fetchStatuses(req);
      this.counters.ok++;
      return result;
    } catch (err) {
      this.counters.error++;
      throw err;
    } finally {
      this.counters.seconds += (performance.now() - started) / 1000;
    }
  }

  /**
   * Applies a response from request `seq`. Entries written by a newer request
   * are kept; covered objects missing from the response are removed (they
   * become notfound).
   */
  private apply(seq: number, result: ObjectStatus[], covers: (key: string) => boolean, replace: boolean): void {
    const newer = (k: string) => (this.keySeq.get(k) ?? 0) > seq;
    const incoming = new Map(result.map((s) => [s.key, s]));
    if (replace) {
      const next = new Map<string, ObjectStatus>();
      const nextSeq = new Map<string, number>();
      for (const [k, s] of incoming) {
        if (!newer(k)) {
          next.set(k, s);
          nextSeq.set(k, seq);
        }
      }
      for (const [k, s] of this.cache) {
        if (newer(k)) {
          next.set(k, s);
          nextSeq.set(k, this.keySeq.get(k)!);
        }
      }
      this.cache = next;
      this.keySeq = nextSeq;
      return;
    }
    for (const k of [...this.cache.keys()]) {
      if (covers(k) && !newer(k) && !incoming.has(k)) {
        this.cache.delete(k);
        this.keySeq.set(k, seq);
      }
    }
    for (const [k, s] of incoming) {
      if (newer(k)) continue;
      this.cache.set(k, s);
      this.keySeq.set(k, seq);
    }
  }

  // --- push to clients -----------------------------------------------------------

  private pushChanges(): void {
    for (const sub of this.subs.values()) {
      const current = this.effective(sub.keys);
      const changes: StatusMap = {};
      for (const [k, s] of Object.entries(current)) {
        if (!sameStatus(sub.lastSent[k], s)) changes[k] = s;
      }
      sub.lastSent = current;
      if (Object.keys(changes).length === 0) continue;
      for (const sink of sub.sinks) sink.send('status', changes);
    }
  }

  private broadcastMeta(): void {
    const meta = this.meta();
    for (const sub of this.subs.values()) for (const sink of sub.sinks) sink.send('meta', meta);
  }

  private heartbeat(): void {
    for (const sub of this.subs.values()) for (const sink of sub.sinks) sink.comment('heartbeat');
  }

  // --- health and staleness ----------------------------------------------------

  private markSuccess(): void {
    const recovered = this.lastError !== null;
    this.lastSuccessAt = this.now();
    this.lastError = null;
    this.health = { ok: true, ...(this.version ? { version: this.version } : {}) };
    if (recovered) {
      this.log.info('Icinga reachable again');
      void this.refreshHealth();
    }
  }

  private markError(err: unknown): void {
    const msg = errorMessage(err);
    if (this.lastError !== msg) this.log.warn({ err: msg }, 'Icinga status fetch failed');
    this.lastError = msg;
    this.health = { ok: false, error: msg };
  }

  private async refreshHealth(): Promise<void> {
    try {
      const h = await this.icinga.healthCheck();
      if (h.version) this.version = h.version;
      if (this.lastError === null) this.health = h;
    } catch (err) {
      this.health = { ok: false, error: errorMessage(err) };
    }
  }

  private isStale(): boolean {
    // A connected event stream means we would have heard about changes.
    if (this.eventsConnected && this.lastError === null && this.lastSuccessAt !== null) return false;
    if (this.lastSuccessAt === null) return this.lastError !== null;
    return this.now() - this.lastSuccessAt > this.opts.staleAfterSec * 1000;
  }

  /** Resolves keys against the cache and applies the stale rule. */
  private effective(keys: string[]): StatusMap {
    const resolved = resolveStatuses(keys, this.cache.values());
    if (!this.isStale()) return resolved;
    const out: StatusMap = {};
    for (const [k, s] of Object.entries(resolved)) out[k] = { ...s, state: 'stale' };
    return out;
  }
}

/** Predicate: does a response to `req` include the object with this key (if it exists)? */
function coverageOf(req: StatusRequest): (key: string) => boolean {
  const hosts = new Set(req.hosts);
  const services = new Set(req.services);
  const withServices = new Set(req.hostsWithServices);
  return (key) => {
    const bang = key.indexOf('!');
    return bang < 0 ? hosts.has(key) : services.has(key) || withServices.has(key.slice(0, bang));
  };
}

function requestItems(req: StatusRequest): string[] {
  return [
    ...req.hosts.map((h) => `h:${h}`),
    ...req.services.map((s) => `s:${s}`),
    ...req.hostsWithServices.map((h) => `a:${h}`),
  ];
}
