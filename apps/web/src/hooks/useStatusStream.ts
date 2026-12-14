import { useEffect, useState } from 'react';
import type { StatusMap, StatusMeta } from '@icinga-monitoring-map/shared';
import { openStatusStream } from '../api/client';

export interface StatusStreamState {
  statuses: StatusMap;
  meta: StatusMeta | null;
  connected: boolean;
  /** Increments when the server says the map definition changed. */
  mapVersion: number;
  deleted: boolean;
}

/** Live status of one map over SSE. */
export function useStatusStream(mapId: string | undefined): StatusStreamState {
  const [state, setState] = useState<StatusStreamState>({
    statuses: {},
    meta: null,
    connected: false,
    mapVersion: 0,
    deleted: false,
  });

  useEffect(() => {
    if (!mapId) return;
    setState((s) => ({ ...s, statuses: {}, meta: null, connected: false, deleted: false }));
    // `close` is only called from stream events, i.e. after it is assigned.
    const close: () => void = openStatusStream(mapId, {
      onSnapshot: (snap) => setState((s) => ({ ...s, statuses: snap.statuses, meta: snap.meta, connected: true })),
      onStatus: (changes) => setState((s) => ({ ...s, statuses: { ...s.statuses, ...changes } })),
      onMeta: (meta) => setState((s) => ({ ...s, meta })),
      onMapChanged: ({ deleted }) => {
        // A deleted map has nothing more to stream; stop reconnecting.
        if (deleted) close();
        setState((s) => ({ ...s, mapVersion: s.mapVersion + 1, deleted }));
      },
      onConnection: (connected) => setState((s) => (s.connected === connected ? s : { ...s, connected })),
    });
    return () => close();
  }, [mapId]);

  return state;
}
