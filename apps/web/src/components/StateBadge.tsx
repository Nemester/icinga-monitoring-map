import { STATE_LABELS, type NormalisedState, type ObjectStatus } from '@icinga-monitoring-map/shared';
import { AckIcon, DowntimeIcon, StateIcon } from './icons';

/** Round badge with the state's icon: color is never the only signal. */
export function StateBadge({
  state,
  size = 18,
  className = '',
}: {
  state: NormalisedState;
  size?: number;
  className?: string;
}) {
  if (state === 'unbound') return null;
  return (
    <span
      className={`state-badge st-${state} ${className}`}
      style={{ width: size, height: size }}
      title={STATE_LABELS[state]}
    >
      <StateIcon state={state} size={Math.round(size * 0.72)} />
    </span>
  );
}

export function HandledIcons({ status, size = 14 }: { status?: ObjectStatus; size?: number }) {
  if (!status) return null;
  return (
    <>
      {status.acknowledged && (
        <span className="handled-icon" title="Acknowledged">
          <AckIcon size={size} />
        </span>
      )}
      {status.inDowntime && (
        <span className="handled-icon" title="In downtime">
          <DowntimeIcon size={size} />
        </span>
      )}
    </>
  );
}
