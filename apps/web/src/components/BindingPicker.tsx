import { useCallback } from 'react';
import { isCompleteBinding, STATE_LABELS, type IcingaBinding } from '@icinga-monitoring-map/shared';
import { api } from '../api/client';
import { Combobox } from './Combobox';
import { StateBadge } from './StateBadge';
import { useResolvedStatus } from './StatusContext';
import { relativeTime } from '../lib/format';

interface Props {
  value: IcingaBinding;
  onChange: (b: IcingaBinding) => void;
  /** Edges can only bind to services. */
  allowHost: boolean;
}

/** Type → host (autocomplete) → service (autocomplete over that host). */
export function BindingPicker({ value, onChange, allowHost }: Props) {
  const searchHosts = useCallback((q: string, s: AbortSignal) => api.searchHosts(q, s), []);
  const host = value.kind === 'none' ? '' : value.host;
  const searchServices = useCallback(
    (q: string, s: AbortSignal) => (host ? api.searchServices(host, q, s) : Promise.resolve([])),
    [host],
  );

  const setKind = (kind: IcingaBinding['kind']) => {
    if (kind === value.kind) return;
    if (kind === 'none') onChange({ kind: 'none' });
    else if (kind === 'host') onChange({ kind: 'host', host });
    else onChange({ kind: 'service', host, service: '' });
  };

  return (
    <fieldset className="binding-picker">
      <legend>Icinga binding</legend>
      <div className="segmented" role="radiogroup" aria-label="Binding type">
        {(['none', ...(allowHost ? ['host'] : []), 'service'] as IcingaBinding['kind'][]).map((k) => (
          <label key={k} className={value.kind === k ? 'on' : ''}>
            <input
              type="radio"
              name="binding-kind"
              checked={value.kind === k}
              onChange={() => setKind(k)}
              data-testid={`binding-kind-${k}`}
            />
            {k === 'none' ? 'None' : k === 'host' ? 'Host' : 'Service'}
          </label>
        ))}
      </div>

      {value.kind !== 'none' && (
        <Combobox
          label="Host"
          value={value.host}
          placeholder="Search hosts…"
          search={searchHosts}
          testId="binding-host"
          onCommit={(h) =>
            onChange(value.kind === 'host' ? { ...value, host: h } : { kind: 'service', host: h, service: '' })
          }
        />
      )}
      {value.kind === 'service' && (
        <Combobox
          label="Service"
          value={value.service}
          placeholder={value.host ? 'Search services…' : 'Pick a host first'}
          disabled={!value.host}
          search={searchServices}
          searchKey={value.host}
          testId="binding-service"
          onCommit={(s) => onChange({ ...value, service: s })}
        />
      )}
      {value.kind === 'host' && (
        <label className="check">
          <input
            type="checkbox"
            checked={!!value.includeServices}
            onChange={(e) =>
              onChange({ kind: 'host', host: value.host, ...(e.target.checked ? { includeServices: true } : {}) })
            }
          />
          Include all services (worst state wins)
        </label>
      )}
      <BindingStatusPreview binding={value} />
    </fieldset>
  );
}

/** Shows the live state of the binding right in the panel. */
function BindingStatusPreview({ binding }: { binding: IcingaBinding }) {
  const r = useResolvedStatus(binding);
  if (binding.kind === 'none') return null;
  if (!isCompleteBinding(binding)) {
    return <div className="binding-preview muted">Incomplete binding</div>;
  }
  return (
    <div className={`binding-preview st-${r.state}`} data-testid="binding-preview" data-state={r.state}>
      <StateBadge state={r.state} size={16} />
      <span>
        {r.loading ? 'Checking…' : STATE_LABELS[r.state]}
        {r.state === 'notfound' && ' — this object does not exist in Icinga'}
      </span>
      {r.status?.output && <div className="binding-preview-output">{r.status.output}</div>}
      {r.status?.lastCheck && <div className="muted small">Last check {relativeTime(r.status.lastCheck)}</div>}
    </div>
  );
}
