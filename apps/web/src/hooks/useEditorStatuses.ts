import { useEffect, useMemo, useState } from 'react';
import type { IcingaBinding, StatusMap } from '@icinga-monitoring-map/shared';
import { bindingKey } from '@icinga-monitoring-map/shared';
import { api } from '../api/client';

/**
 * Editor live status: polls the status of the *current, unsaved*
 * bindings, so a new binding can be verified immediately (D-6).
 */
export function useEditorStatuses(bindings: IcingaBinding[], intervalSec: number): StatusMap {
  const [statuses, setStatuses] = useState<StatusMap>({});
  // Stable identity for the set of bindings, so drags don't re-trigger queries.
  const signature = useMemo(() => {
    const keys = new Map<string, IcingaBinding>();
    for (const b of bindings) {
      const k = bindingKey(b);
      if (k) keys.set(k, b);
    }
    return JSON.stringify([...keys.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }, [bindings]);

  useEffect(() => {
    const unique = (JSON.parse(signature) as [string, IcingaBinding][]).map(([, b]) => b);
    if (unique.length === 0) {
      setStatuses({});
      return;
    }
    let ctrl = new AbortController();
    const run = () => {
      ctrl.abort();
      ctrl = new AbortController();
      api
        .queryStatus(unique, ctrl.signal)
        .then((snap) => setStatuses(snap.statuses))
        .catch(() => {
          /* keep last values; the view shows connectivity problems */
        });
    };
    const debounce = setTimeout(run, 300);
    const timer = setInterval(run, Math.max(5, intervalSec) * 1000);
    return () => {
      clearTimeout(debounce);
      clearInterval(timer);
      ctrl.abort();
    };
  }, [signature, intervalSec]);

  return statuses;
}
