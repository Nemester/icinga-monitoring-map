import { STATE_LABELS } from '@icinga-monitoring-map/shared';
import type { Problem } from '../lib/problems';
import { bindingLabel, relativeTime } from '../lib/format';
import { HandledIcons, StateBadge } from './StateBadge';

interface Props {
  problems: Problem[];
  now: number;
  onPick: (p: Problem) => void;
  onClose?: () => void;
}

/** Current non-OK objects of the map, worst first (live view side panel). */
export function ProblemList({ problems, now, onPick, onClose }: Props) {
  return (
    <aside className="problem-list" data-testid="problem-list" aria-label="Problems">
      <div className="problem-list-header">
        <span className="panel-title">Problems ({problems.length})</span>
        {onClose && (
          <button type="button" className="ghost small" onClick={onClose} title="Hide the problem list">
            ✕
          </button>
        )}
      </div>
      {problems.length === 0 ? (
        <p className="muted small problem-list-empty">No problems. Everything on this map is OK.</p>
      ) : (
        <ul>
          {problems.map((p) => (
            <li key={p.elementId}>
              <button
                type="button"
                className={`problem-row st-${p.state} ${p.status.handled ? 'st-handled' : ''}`}
                onClick={() => onPick(p)}
                title="Show on the map"
                data-testid="problem-row"
                data-state={p.state}
              >
                <StateBadge state={p.state} size={16} />
                <span className="problem-text">
                  <span className="problem-title">
                    {p.title}
                    <HandledIcons status={p.status} size={12} />
                  </span>
                  <span className="problem-object">
                    {bindingLabel(p.binding)} · {STATE_LABELS[p.state]}
                    {p.status.lastStateChange && <> · since {relativeTime(p.status.lastStateChange, now)}</>}
                  </span>
                  {p.status.output && <span className="problem-output">{p.status.output}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
