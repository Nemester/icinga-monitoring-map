import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';

/** Raw Icinga 2 API object as returned by /v1/objects/*. */
export interface StubObject {
  type: 'Host' | 'Service';
  attrs: Record<string, unknown> & { name: string; host_name?: string };
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: {
    filter?: string;
    filter_vars?: Record<string, unknown>;
    attrs?: string[];
    queue?: string;
    types?: string[];
  } | null;
}

const now = Math.floor(Date.now() / 1000);

export function host(name: string, state: number, extra: Record<string, unknown> = {}): StubObject {
  return {
    type: 'Host',
    attrs: {
      name,
      display_name: name.toUpperCase(),
      state,
      state_type: 1,
      last_check: now - 10,
      last_check_result: { output: state === 0 ? 'PING OK' : 'PING CRITICAL - Packet loss = 100%' },
      last_state_change: now - 3600,
      acknowledgement: 0,
      downtime_depth: 0,
      last_reachable: true,
      ...extra,
    },
  };
}

export function service(
  hostName: string,
  name: string,
  state: number,
  extra: Record<string, unknown> = {},
): StubObject {
  return {
    type: 'Service',
    attrs: {
      name,
      host_name: hostName,
      display_name: name,
      state,
      state_type: 1,
      last_check: now - 5,
      last_check_result: { output: `${name} state ${state}\nperfdata line` },
      last_state_change: now - 600,
      acknowledgement: 0,
      downtime_depth: 0,
      last_reachable: true,
      ...extra,
    },
  };
}

/**
 * Minimal Icinga 2 API stand-in. Understands exactly the filters the app
 * sends and rejects anything else, which also proves user
 * input never ends up inside the filter string.
 */
export class IcingaStub {
  objects: StubObject[] = [];
  requests: RecordedRequest[] = [];
  user = 'icinga-monitoring-map';
  password = 'stub-secret';
  /** Force an HTTP status for all requests (e.g. 500), or 'hang' to never answer. */
  fail: number | 'hang' | null = null;
  /** HTTP status to answer /v1/events with (e.g. 403 = permission missing). */
  eventsStatus = 200;
  private eventStreams = new Set<http.ServerResponse>();
  eventConnections = 0;
  /** Simulates a proxy that accepts the event stream and closes it right away. */
  closeEventsImmediately = false;
  private server: http.Server | https.Server | null = null;
  private sockets = new Set<import('node:net').Socket>();
  port = 0;

  constructor(private readonly tls?: { key: string; cert: string }) {}

  get url(): string {
    return `${this.tls ? 'https' : 'http'}://127.0.0.1:${this.port}`;
  }

  async start(port = 0): Promise<void> {
    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => this.handle(req, res);
    this.server = this.tls ? https.createServer(this.tls, handler) : http.createServer(handler);
    this.server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  /** Sends one event line (as Icinga does: one JSON object per line) to all open streams. */
  emit(event: Record<string, unknown>): void {
    for (const r of this.eventStreams) r.write(`${JSON.stringify({ timestamp: Date.now() / 1000, ...event })}\n`);
  }

  get openEventStreams(): number {
    return this.eventStreams.size;
  }

  /** Ends all open event streams (server-side close). */
  closeEventStreams(): void {
    for (const r of this.eventStreams) r.end();
    this.eventStreams.clear();
  }

  /** Changes an object's attributes in place. */
  set(key: string, attrs: Record<string, unknown>): void {
    const [h, svc] = key.split('!');
    const o = this.objects.find((x) =>
      svc ? x.attrs.host_name === h && x.attrs.name === svc : x.type === 'Host' && x.attrs.name === h,
    );
    if (!o) throw new Error(`no stub object ${key}`);
    Object.assign(o.attrs, attrs);
  }

  async stop(): Promise<void> {
    this.closeEventStreams();
    if (!this.server) return;
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? (JSON.parse(raw) as RecordedRequest['body']) : null;
      this.requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      if (this.fail === 'hang') return;
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (this.fail) return send(this.fail, { error: this.fail, status: 'Stub failure' });

      const expected = `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`;
      if (req.headers.authorization !== expected) return send(401, { error: 401, status: 'Unauthorized' });

      if (req.method === 'POST' && req.url === '/v1/events') {
        if (this.eventsStatus !== 200)
          return send(this.eventsStatus, { error: this.eventsStatus, status: 'No permission' });
        if (!body || typeof (body as { queue?: unknown }).queue !== 'string') return send(400, { error: 400 });
        this.eventConnections++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.flushHeaders();
        if (this.closeEventsImmediately) {
          res.end();
          return;
        }
        this.eventStreams.add(res);
        res.on('close', () => this.eventStreams.delete(res));
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/status/IcingaApplication') {
        return send(200, { results: [{ status: { icingaapplication: { app: { version: 'r2.14.2-1' } } } }] });
      }
      if (req.method !== 'POST' || req.headers['x-http-method-override'] !== 'GET') {
        return send(405, { error: 405, status: 'Expected POST with X-HTTP-Method-Override: GET' });
      }
      const m = /^\/v1\/objects\/(hosts|services)$/.exec(req.url ?? '');
      if (!m) return send(404, { error: 404, status: 'Not found' });
      const type = m[1] === 'hosts' ? 'Host' : 'Service';
      const vars = body?.filter_vars ?? {};
      let match: (o: StubObject) => boolean;
      switch (body?.filter) {
        case undefined:
          match = () => true;
          break;
        case 'host.name in names':
          match = (o) => (vars.names as string[]).includes(o.attrs.name);
          break;
        case 'host.name == probe':
          match = (o) => o.attrs.name === vars.probe;
          break;
        case 'service.__name in keys':
          match = (o) => (vars.keys as string[]).includes(`${o.attrs.host_name}!${o.attrs.name}`);
          break;
        case 'service.host_name in hosts':
          match = (o) => (vars.hosts as string[]).includes(o.attrs.host_name!);
          break;
        default:
          return send(400, { error: 400, status: `Unexpected filter: ${body?.filter}` });
      }
      const results = this.objects
        .filter((o) => o.type === type && match(o))
        .map((o) => {
          const attrs = body?.attrs
            ? Object.fromEntries(Object.entries(o.attrs).filter(([k]) => body.attrs!.includes(k)))
            : o.attrs;
          return {
            name: type === 'Host' ? o.attrs.name : `${o.attrs.host_name}!${o.attrs.name}`,
            type,
            attrs,
          };
        });
      send(200, { results });
    });
  }
}
