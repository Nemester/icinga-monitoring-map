import type {
  ApiErrorBody,
  IcingaBinding,
  MapSummary,
  MapVersion,
  MapVersionSummary,
  NameEntry,
  StatusMap,
  StatusMeta,
  StatusSnapshot,
  TopoMap,
  UiConfig,
} from '@icinga-monitoring-map/shared';

/** The only way views talk to the backend. */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** `/api/maps/<id><path>` with the id encoded. */
const mapUrl = (id: string, path = '') => `/api/maps/${encodeURIComponent(id)}${path}`;

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    const err = (json as ApiErrorBody | undefined)?.error;
    throw new ApiError(err?.message ?? `HTTP ${res.status}`, res.status, err?.code ?? 'http_error', err?.details);
  }
  return json as T;
}

export const api = {
  config: () => request<UiConfig>('GET', '/api/config'),

  listMaps: () => request<MapSummary[]>('GET', '/api/maps'),
  getMap: (id: string) => request<TopoMap>('GET', mapUrl(id)),
  createMap: (name: string, description?: string) =>
    request<TopoMap>('POST', '/api/maps', { name, ...(description ? { description } : {}) }),
  /** Import: the body is a full map document (validated by the server). */
  importMap: (doc: unknown) => request<TopoMap>('POST', '/api/maps', doc),
  saveMap: (map: TopoMap) => request<TopoMap>('PUT', mapUrl(map.id), map),
  deleteMap: (id: string) => request<void>('DELETE', mapUrl(id)),
  duplicateMap: (id: string) => request<TopoMap>('POST', mapUrl(id, '/duplicate')),
  exportUrl: (id: string) => mapUrl(id, '/export'),

  listVersions: (id: string) => request<MapVersionSummary[]>('GET', mapUrl(id, '/versions')),
  getVersion: (id: string, version: number) => request<MapVersion>('GET', mapUrl(id, `/versions/${version}`)),
  /** `updatedAt` is the current map's value as loaded (conflict check). */
  restoreVersion: (id: string, version: number, updatedAt: string) =>
    request<TopoMap>('POST', mapUrl(id, `/versions/${version}/restore`), { updatedAt }),

  searchHosts: (q: string, signal?: AbortSignal) =>
    request<NameEntry[]>('GET', `/api/icinga/hosts?q=${encodeURIComponent(q)}`, undefined, signal),
  searchServices: (host: string, q: string, signal?: AbortSignal) =>
    request<NameEntry[]>(
      'GET',
      `/api/icinga/services?host=${encodeURIComponent(host)}&q=${encodeURIComponent(q)}`,
      undefined,
      signal,
    ),

  mapStatus: (id: string) => request<StatusSnapshot>('GET', mapUrl(id, '/status')),
  queryStatus: (bindings: IcingaBinding[], signal?: AbortSignal) =>
    request<StatusSnapshot>('POST', '/api/status/query', { bindings }, signal),
};

export interface StatusStreamHandlers {
  onSnapshot(s: StatusSnapshot): void;
  onStatus(changes: StatusMap): void;
  onMeta(meta: StatusMeta): void;
  onMapChanged(info: { mapId: string; deleted: boolean }): void;
  onConnection(connected: boolean): void;
}

/** Opens the SSE status stream for a map. Returns a close function. EventSource reconnects by itself. */
export function openStatusStream(mapId: string, h: StatusStreamHandlers): () => void {
  const es = new EventSource(mapUrl(mapId, '/status/stream'));
  const parse =
    <T>(fn: (v: T) => void) =>
    (ev: MessageEvent<string>) => {
      try {
        fn(JSON.parse(ev.data) as T);
      } catch {
        /* ignore malformed event */
      }
    };
  es.addEventListener('snapshot', parse(h.onSnapshot));
  es.addEventListener('status', parse(h.onStatus));
  es.addEventListener('meta', parse(h.onMeta));
  es.addEventListener('mapchanged', parse(h.onMapChanged));
  es.onopen = () => h.onConnection(true);
  es.onerror = () => h.onConnection(false);
  return () => es.close();
}
