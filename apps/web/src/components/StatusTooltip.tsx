import { isProblem, STATE_LABELS, type IcingaBinding } from '@icinga-monitoring-map/shared';
import { useNow } from '../hooks/useNow';
import { bindingLabel, relativeTime } from '../lib/format';
import type { ResolvedStatus } from './StatusContext';
import { StateBadge } from './StateBadge';
import { AckIcon, DowntimeIcon } from './icons';

export interface TooltipTarget {
  title: string;
  binding: IcingaBinding;
  resolved: ResolvedStatus;
  x: number;
  y: number;
  link: string | null;
  /** Drill-down target name (D-37); replaces the Icinga Web hint. */
  mapLink?: string | null;
  /** Down dependencies affecting this node (D-38). */
  affectedBy?: string[];
  /** Touch screen: the hint says "tap again" instead of "click" (D-40). */
  touch?: boolean;
}

/** Hover tooltip. */
export function StatusTooltip({ target }: { target: TooltipTarget | null }) {
  const now = useNow();
  if (!target) return null;
  const { resolved: r, binding } = target;
  const s = r.status;
  // Keep the tooltip inside the viewport.
  const left = Math.min(target.x + 16, window.innerWidth - 340);
  const top = Math.min(target.y + 16, window.innerHeight - 180);
  return (
    <div className="tooltip" style={{ left, top }} role="tooltip" data-testid="status-tooltip">
      <div className="tooltip-title">{target.title}</div>
      <div className="tooltip-object">{bindingLabel(binding)}</div>
      {binding.kind !== 'none' && (
        <>
          <div className={`tooltip-state st-${r.state}`}>
            <StateBadge state={r.state} size={16} />
            <strong>{r.loading ? 'Loading…' : STATE_LABELS[r.state]}</strong>
            {/* Hard/soft only applies to real check results. */}
            {s && (s.state === 'ok' || isProblem(s.state)) && (
              <span className="muted">({s.hard ? 'hard' : 'soft'})</span>
            )}
          </div>
          {s?.output && <div className="tooltip-output">{s.output}</div>}
          {s && (
            <div className="tooltip-meta">
              Last check: {relativeTime(s.lastCheck, now)}
              {s.lastStateChange && <> · changed {relativeTime(s.lastStateChange, now)}</>}
            </div>
          )}
          {(s?.acknowledged || s?.inDowntime) && (
            <div className="tooltip-flags">
              {s.acknowledged && (
                <span>
                  <AckIcon size={13} /> Acknowledged
                </span>
              )}
              {s.inDowntime && (
                <span>
                  <DowntimeIcon size={13} /> In downtime
                </span>
              )}
            </div>
          )}
          {!target.mapLink && target.link && (
            <div className="tooltip-hint">{target.touch ? 'Tap again' : 'Click'} to open in Icinga Web</div>
          )}
        </>
      )}
      {target.affectedBy && target.affectedBy.length > 0 && (
        <div className="tooltip-impact" data-testid="tooltip-impact">
          Affected by: {target.affectedBy.join(', ')}
        </div>
      )}
      {target.mapLink && (
        <div className="tooltip-hint">
          {target.touch ? 'Tap again' : 'Click'} to open map “{target.mapLink}”
        </div>
      )}
    </div>
  );
}
