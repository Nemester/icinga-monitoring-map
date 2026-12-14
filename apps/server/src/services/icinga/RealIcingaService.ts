import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Agent, fetch } from 'undici';
import type { Logger } from 'pino';
import type { NameEntry, ObjectStatus, ProviderHealth, StatusRequest } from '@icinga-monitoring-map/shared';
import type { EventHandlers, IcingaService } from './IcingaService.js';
import { normalise, type IcingaAttrs, type IcingaObject } from './normalise.js';

export interface RealIcingaOptions {
  url: string;
  user: string;
  password: string;
  caFile: string | null;
  insecureTls: boolean;
  timeoutMs?: number;
  nameCacheTtlMs?: number;
  /** Event stream: reconnect after this much silence (ms); guards against silently dropped connections. */
  eventIdleMs?: number;
  /** Event stream: a connection must stay up this long (ms) before the retry backoff resets. */
  eventStableMs?: number;
  /** Event stream: wait before retrying after auth/permission errors (ms). */
  eventAuthRetryMs?: number;
}

/** Event types that can change what the map shows. */
export const EVENT_TYPES = [
  'CheckResult',
  'StateChange',
  'AcknowledgementSet',
  'AcknowledgementCleared',
  'DowntimeStarted',
  'DowntimeRemoved',
];

const STATUS_ATTRS = [
  'name',
  'display_name',
  'state',
  'state_type',
  'last_check',
  'last_check_result',
  'last_state_change',
  'acknowledgement',
  'downtime_depth',
  'last_reachable',
];
const SERVICE_STATUS_ATTRS = [...STATUS_ATTRS, 'host_name'];

interface NameCache {
  hosts: NameEntry[];
  services: Map<string, NameEntry[]>;
  loadedAt: number;
}

export class IcingaHttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * Talks to the Icinga 2 REST API. Read-only: every request is
 * a POST with X-HTTP-Method-Override: GET, and all user input goes through
 * filter_vars.
 */
export class RealIcingaService implements IcingaService {
  private readonly dispatcher: Agent;
  /** Separate connection pool for the long-lived event stream (no body timeout). */
  private readonly eventDispatcher: Agent;
  private readonly authHeader: string;
  private nameCache: NameCache | null = null;
  private nameCacheLoading: Promise<NameCache> | null = null;

  constructor(
    private readonly opts: RealIcingaOptions,
    private readonly log: Logger,
  ) {
    const connect = {
      ca: opts.caFile ? fs.readFileSync(opts.caFile) : undefined,
      rejectUnauthorized: !opts.insecureTls,
    };
    this.dispatcher = new Agent({ connect });
    this.eventDispatcher = new Agent({ connect, bodyTimeout: 0, headersTimeout: opts.timeoutMs ?? 10_000 });
    this.authHeader = `Basic ${Buffer.from(`${opts.user}:${opts.password}`).toString('base64')}`;
  }

  async close(): Promise<void> {
    await Promise.all([this.dispatcher.destroy(), this.eventDispatcher.destroy()]);
  }

  /**
   * Subscribes to Icinga's /v1/events stream (needs the events/* permissions).
   * Reconnects with exponential backoff (reset only after a connection stayed
   * up for a while, so a flapping stream cannot hammer Icinga); after 401/403
   * it retries only every few minutes. A stream without any data for
   * `eventIdleMs` is assumed dead (e.g. dropped by a firewall) and reconnected.
   */
  subscribeEvents(handlers: EventHandlers): () => void {
    const queue = `icinga-monitoring-map-${randomUUID()}`;
    const idleMs = this.opts.eventIdleMs ?? 120_000;
    const stableMs = this.opts.eventStableMs ?? 30_000;
    const authRetryMs = this.opts.eventAuthRetryMs ?? 5 * 60_000;
    let stopped = false;
    let current: AbortController | null = null;
    let wake: (() => void) | null = null;
    let backoff = 1000;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });

    const handleLine = (line: string) => {
      const key = eventObjectKey(line);
      if (key) handlers.onEvent([key]);
    };

    const runOnce = async (ctrl: AbortController) => {
      const res = await fetch(`${this.opts.url}/v1/events`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: this.authHeader },
        body: JSON.stringify({ queue, types: EVENT_TYPES }),
        dispatcher: this.eventDispatcher,
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        throw new IcingaHttpError(
          res.status === 401 || res.status === 403
            ? `Icinga event stream not permitted (${res.status}); grant events/* to the API user`
            : `Icinga event stream returned HTTP ${res.status}`,
          res.status,
        );
      }
      handlers.onState({ connected: true });
      const connectedAt = Date.now();
      let lastData = Date.now();
      // Watchdog: a silent stream may have been dropped without a FIN; reconnect.
      const watchdog = setInterval(
        () => {
          if (Date.now() - lastData >= idleMs) ctrl.abort(new Error('event stream idle; reconnecting'));
        },
        Math.max(250, Math.floor(idleMs / 4)),
      );
      watchdog.unref();
      try {
        const decoder = new TextDecoder();
        let buf = '';
        for await (const chunk of res.body) {
          lastData = Date.now();
          buf += decoder.decode(chunk as Uint8Array, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line) handleLine(line);
          }
          if (buf.length > 1_000_000) buf = ''; // never buffer unbounded garbage
        }
      } catch (err) {
        if (ctrl.signal.aborted && ctrl.signal.reason instanceof Error) throw ctrl.signal.reason;
        throw err;
      } finally {
        clearInterval(watchdog);
        if (Date.now() - connectedAt >= stableMs) backoff = 1000;
      }
      throw new IcingaHttpError('Icinga closed the event stream');
    };

    void (async () => {
      while (!stopped) {
        current = new AbortController();
        try {
          await runOnce(current);
        } catch (err) {
          if (stopped) break;
          const message = describeError(err);
          handlers.onState({ connected: false, error: message });
          const denied = err instanceof IcingaHttpError && (err.status === 401 || err.status === 403);
          await sleep(denied ? authRetryMs : backoff);
          backoff = Math.min(backoff * 2, 30_000);
        }
      }
    })();

    return () => {
      stopped = true;
      current?.abort();
      wake?.();
    };
  }

  async fetchStatuses(req: StatusRequest): Promise<ObjectStatus[]> {
    const allHosts = [...new Set([...req.hosts, ...req.hostsWithServices])];
    const [hosts, services, hostServices] = await Promise.all([
      allHosts.length
        ? this.query('hosts', { filter: 'host.name in names', filter_vars: { names: allHosts }, attrs: STATUS_ATTRS })
        : [],
      req.services.length
        ? this.query('services', {
            filter: 'service.__name in keys',
            filter_vars: { keys: req.services },
            attrs: SERVICE_STATUS_ATTRS,
          })
        : [],
      req.hostsWithServices.length
        ? this.query('services', {
            filter: 'service.host_name in hosts',
            filter_vars: { hosts: req.hostsWithServices },
            attrs: SERVICE_STATUS_ATTRS,
          })
        : [],
    ]);
    const out = new Map<string, ObjectStatus>();
    for (const o of hosts) out.set(o.attrs.name, normalise({ ...o, type: 'Host' }));
    for (const o of [...services, ...hostServices]) {
      const s = normalise({ ...o, type: 'Service' });
      out.set(s.key, s);
    }
    return [...out.values()];
  }

  async listHosts(): Promise<NameEntry[]> {
    return (await this.names()).hosts;
  }

  async listServices(host: string): Promise<NameEntry[]> {
    let cache = await this.names();
    // "On demand" refresh: an unknown host may simply be new.
    if (!cache.services.has(host) && Date.now() - cache.loadedAt > 30_000) cache = await this.names(true);
    return cache.services.get(host) ?? [];
  }

  async healthCheck(): Promise<ProviderHealth> {
    try {
      // Cheap reachability + auth probe that only needs objects/query/Host.
      await this.query('hosts', {
        filter: 'host.name == probe',
        filter_vars: { probe: '__icinga_monitoring_map_healthcheck__' },
        attrs: ['name'],
      });
    } catch (err) {
      return { ok: false, error: describeError(err) };
    }
    // The version needs the optional "status/query" permission.
    try {
      const body = (await this.request('GET', '/v1/status/IcingaApplication')) as {
        results?: { status?: { icingaapplication?: { app?: { version?: string } } } }[];
      };
      const version = body.results?.[0]?.status?.icingaapplication?.app?.version;
      return version ? { ok: true, version } : { ok: true };
    } catch {
      return { ok: true };
    }
  }

  /** Name cache for the binding picker, refreshed every 5 minutes (or when forced). */
  private async names(force = false): Promise<NameCache> {
    const ttl = this.opts.nameCacheTtlMs ?? 5 * 60_000;
    if (!force && this.nameCache && Date.now() - this.nameCache.loadedAt < ttl) return this.nameCache;
    if (this.nameCacheLoading) return this.nameCacheLoading;
    this.nameCacheLoading = (async () => {
      try {
        const [hosts, services] = await Promise.all([
          this.query('hosts', { attrs: ['name', 'display_name'] }),
          this.query('services', { attrs: ['name', 'display_name', 'host_name'] }),
        ]);
        const byHost = new Map<string, NameEntry[]>();
        for (const s of services) {
          const h = s.attrs.host_name ?? '';
          if (!byHost.has(h)) byHost.set(h, []);
          byHost.get(h)!.push({ name: s.attrs.name, displayName: s.attrs.display_name ?? s.attrs.name });
        }
        this.nameCache = {
          hosts: hosts.map((h) => ({ name: h.attrs.name, displayName: h.attrs.display_name ?? h.attrs.name })),
          services: byHost,
          loadedAt: Date.now(),
        };
        this.log.debug({ hosts: hosts.length, services: services.length }, 'Icinga name cache refreshed');
        return this.nameCache;
      } catch (err) {
        if (this.nameCache) {
          this.log.warn({ err: describeError(err) }, 'Name cache refresh failed; using previous list');
          return this.nameCache;
        }
        throw err;
      } finally {
        this.nameCacheLoading = null;
      }
    })();
    return this.nameCacheLoading;
  }

  private async query(
    type: 'hosts' | 'services',
    body: Record<string, unknown>,
  ): Promise<Omit<IcingaObject, 'type'>[]> {
    const res = (await this.request('POST', `/v1/objects/${type}`, body)) as {
      results?: { name: string; attrs: IcingaAttrs }[];
    };
    return res.results ?? [];
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: this.authHeader,
    };
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      headers['X-HTTP-Method-Override'] = 'GET';
    }
    let res;
    try {
      res = await fetch(`${this.opts.url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        dispatcher: this.dispatcher,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
    } catch (err) {
      throw new IcingaHttpError(`Icinga request failed: ${describeError(err)}`);
    }
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { status?: string };
        if (j.status) detail = `: ${j.status}`;
      } catch {
        /* ignore non-JSON error bodies */
      }
      if (res.status === 401) throw new IcingaHttpError('Icinga rejected the API credentials (401)', 401);
      throw new IcingaHttpError(`Icinga returned HTTP ${res.status}${detail}`, res.status);
    }
    return res.json();
  }
}

/** Short reason for logs and the health endpoint: our own message, "timeout", or the network error code. */
function describeError(err: unknown): string {
  if (err instanceof IcingaHttpError) return err.message;
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'timeout';
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    return cause?.code ?? cause?.message ?? err.message;
  }
  return String(err);
}

/**
 * Object key ("host" or "host!service") an Icinga event line refers to.
 * Check results, state changes and acknowledgements carry `host`/`service`;
 * downtime events carry the object inside `downtime`.
 */
export function eventObjectKey(line: string): string | null {
  let ev: { host?: unknown; service?: unknown; downtime?: { host_name?: unknown; service_name?: unknown } };
  try {
    ev = JSON.parse(line) as typeof ev;
  } catch {
    return null;
  }
  if (typeof ev !== 'object' || ev === null) return null;
  const host = typeof ev.host === 'string' ? ev.host : ev.downtime?.host_name;
  const service = typeof ev.host === 'string' ? ev.service : ev.downtime?.service_name;
  if (typeof host !== 'string' || host === '') return null;
  return typeof service === 'string' && service !== '' ? `${host}!${service}` : host;
}
