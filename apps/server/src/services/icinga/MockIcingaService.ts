import type {
  MockStateInput,
  NameEntry,
  ObjectStatus,
  ProviderHealth,
  StatusRequest,
} from '@icinga-monitoring-map/shared';
import { NotFoundError, ValidationError } from '../../errors.js';
import type { EventHandlers, IcingaService } from './IcingaService.js';

type MockState = MockStateInput['state'];

interface MockObject {
  key: string;
  host: string;
  service?: string;
  displayName: string;
  state: MockState;
  hard: boolean;
  acknowledged: boolean;
  inDowntime: boolean;
  output: string;
  lastStateChange: number; // ms
  checkOffset: number; // ms, spreads "last check" times
  pinned: boolean; // excluded from random flips
}

const HOSTS = ['proxy01', 'proxy02', 'backend01', 'backend02', 'db01', 'db02', 'cache01'];
const COMMON_SERVICES = ['ping', 'http', 'https-cert', 'disk', 'load'];
const CONNECTION_CHECKS = [
  'backend01!db-connection',
  'backend02!db-connection',
  'proxy01!backend-http',
  'proxy01!backend02-http',
  'backend01!redis-connection',
];

const CHECK_PERIOD_MS = 60_000;

const OUTPUTS: Record<MockState, (name: string) => string> = {
  ok: (n) => `OK - ${n} is fine`,
  warning: (n) => `WARNING - ${n} above warning threshold`,
  critical: (n) => `CRITICAL - ${n} failed`,
  unknown: (n) => `UNKNOWN - ${n} check could not run`,
  unreachable: (n) => `UNREACHABLE - parent of ${n} is down`,
  pending: () => '',
};

export interface MockOptions {
  flipIntervalSec: number;
  random?: () => number;
  now?: () => number;
}

/**
 * In-memory Icinga stand-in: seed data, periodic random flips,
 * and a hook to force states for tests and demos.
 */
export class MockIcingaService implements IcingaService {
  private readonly objects = new Map<string, MockObject>();
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<EventHandlers>();
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly opts: MockOptions) {
    this.random = opts.random ?? Math.random;
    this.now = opts.now ?? Date.now;
    this.seed();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.flip(), this.opts.flipIntervalSec * 1000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async fetchStatuses(req: StatusRequest): Promise<ObjectStatus[]> {
    const wanted = new Set<string>([...req.hosts, ...req.services]);
    const withServices = new Set(req.hostsWithServices);
    const out: ObjectStatus[] = [];
    for (const o of this.objects.values()) {
      if (wanted.has(o.key) || (o.service && withServices.has(o.host)) || (!o.service && withServices.has(o.key))) {
        out.push(this.toStatus(o));
      }
    }
    return out;
  }

  async listHosts(): Promise<NameEntry[]> {
    return [...this.objects.values()]
      .filter((o) => !o.service)
      .map((o) => ({ name: o.host, displayName: o.displayName }));
  }

  async listServices(host: string): Promise<NameEntry[]> {
    return [...this.objects.values()]
      .filter((o) => o.service && o.host === host)
      .map((o) => ({ name: o.service!, displayName: o.displayName }));
  }

  async healthCheck(): Promise<ProviderHealth> {
    return { ok: true, version: 'mock' };
  }

  /** Emits an event for every state change, like Icinga's /v1/events stream. */
  subscribeEvents(handlers: EventHandlers): () => void {
    this.listeners.add(handlers);
    queueMicrotask(() => handlers.onState({ connected: true }));
    return () => {
      this.listeners.delete(handlers);
    };
  }

  private emit(keys: string[]): void {
    if (keys.length === 0) return;
    for (const l of this.listeners) l.onEvent(keys);
  }

  /** Forces a state (POST /api/mock/state). The object is then excluded from random flips. */
  setState(input: MockStateInput): ObjectStatus {
    const o = this.objects.get(input.key);
    if (!o) throw new NotFoundError(`Mock object ${input.key} does not exist`);
    if (!o.service && (input.state === 'warning' || input.state === 'unknown')) {
      throw new ValidationError(`Hosts can only be ok, critical, unreachable or pending (got ${input.state})`);
    }
    this.apply(o, input.state, input.output);
    // Like Icinga, recovery clears a (non-sticky) acknowledgement.
    if (input.state === 'ok') o.acknowledged = false;
    o.pinned = true;
    this.emit([o.key]);
    return this.toStatus(o);
  }

  /** Changes 1–2 random unpinned services, weighted toward ok. */
  flip(): void {
    const candidates = [...this.objects.values()].filter((o) => o.service && !o.pinned);
    const count = 1 + Math.floor(this.random() * 2);
    const changed: string[] = [];
    for (let i = 0; i < count && candidates.length; i++) {
      const idx = Math.floor(this.random() * candidates.length);
      const o = candidates.splice(idx, 1)[0]!;
      const r = this.random();
      const state: MockState = r < 0.65 ? 'ok' : r < 0.83 ? 'warning' : r < 0.95 ? 'critical' : 'unknown';
      this.apply(o, state);
      changed.push(o.key);
    }
    this.emit(changed);
  }

  private apply(o: MockObject, state: MockState, output?: string): void {
    if (o.state !== state) o.lastStateChange = this.now();
    o.state = state;
    o.hard = state === 'ok' || this.random() < 0.6;
    o.output = output ?? OUTPUTS[state](o.service ?? o.host);
  }

  private toStatus(o: MockObject): ObjectStatus {
    const now = this.now();
    const s: ObjectStatus = {
      key: o.key,
      state: o.state,
      hard: o.hard,
      handled: o.acknowledged || o.inDowntime,
      acknowledged: o.acknowledged,
      inDowntime: o.inDowntime,
      lastStateChange: new Date(o.lastStateChange).toISOString(),
    };
    if (o.state !== 'pending') {
      s.output = o.output;
      // Each object is "checked" once per minute, at its own offset.
      s.lastCheck = new Date(now - ((now + o.checkOffset) % CHECK_PERIOD_MS)).toISOString();
    }
    return s;
  }

  private seed(): void {
    const start = this.now() - 3600_000;
    let offset = 0;
    const add = (host: string, service?: string) => {
      const key = service ? `${host}!${service}` : host;
      this.objects.set(key, {
        key,
        host,
        ...(service ? { service } : {}),
        displayName: service ? service.replace(/-/g, ' ') : host.toUpperCase(),
        state: 'ok',
        hard: true,
        acknowledged: false,
        inDowntime: false,
        output: OUTPUTS.ok(service ?? host),
        lastStateChange: start,
        checkOffset: (offset += 7919) % CHECK_PERIOD_MS,
        pinned: false,
      });
    };
    for (const h of HOSTS) {
      add(h);
      for (const s of COMMON_SERVICES) add(h, s);
    }
    for (const k of CONNECTION_CHECKS) {
      const [h, s] = k.split('!') as [string, string];
      add(h, s);
    }

    const special = (key: string, patch: Partial<MockObject>) => {
      const o = this.objects.get(key)!;
      Object.assign(o, patch, { pinned: true });
      if (patch.state) o.output = OUTPUTS[patch.state](o.service ?? o.host);
    };
    // One unreachable host (its services are unreachable too).
    for (const o of this.objects.values()) {
      if (o.host === 'cache01') special(o.key, { state: 'unreachable' });
    }
    // One acknowledged problem.
    special('backend01!redis-connection', { state: 'critical', acknowledged: true });
    // One object in downtime, with a problem.
    special('db02', { inDowntime: true });
    special('db02!disk', { state: 'critical', inDowntime: true });
    // One pending service.
    special('proxy02!https-cert', { state: 'pending' });
  }
}
