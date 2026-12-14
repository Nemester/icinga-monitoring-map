import { memo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  useInternalNode,
  type EdgeProps,
  type EdgeTypes,
  type InternalNode,
} from '@xyflow/react';
import { NORMALISED_STATES } from '@icinga-monitoring-map/shared';
import type { TopoFlowEdge } from '../lib/flow';
import { HandledIcons, StateBadge } from './StateBadge';
import { statusClasses, useResolvedStatus } from './StatusContext';

/*
 * Floating edges: the endpoints are where the line between the two node
 * centres crosses each node's border, so edges stay tidy from any side.
 */

function centre(n: InternalNode) {
  const w = n.measured.width ?? 0;
  const h = n.measured.height ?? 0;
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h };
}

function intersection(node: InternalNode, other: InternalNode) {
  const a = centre(node);
  const b = centre(other);
  const w = a.w / 2 || 1;
  const h = a.h / 2 || 1;
  const xx1 = (b.x - a.x) / (2 * w) - (b.y - a.y) / (2 * h);
  const yy1 = (b.x - a.x) / (2 * w) + (b.y - a.y) / (2 * h);
  const k = 1 / (Math.abs(xx1) + Math.abs(yy1) || 1);
  const xx3 = k * xx1;
  const yy3 = k * yy1;
  return { x: w * (xx3 + yy3) + a.x, y: h * (-xx3 + yy3) + a.y };
}

function sideOf(node: InternalNode, p: { x: number; y: number }): Position {
  const c = centre(node);
  const left = c.x - c.w / 2;
  const top = c.y - c.h / 2;
  if (Math.abs(p.x - left) < 1.5) return Position.Left;
  if (Math.abs(p.x - (left + c.w)) < 1.5) return Position.Right;
  if (Math.abs(p.y - top) < 1.5) return Position.Top;
  return Position.Bottom;
}

function StatusEdgeView({ id, source, target, data, selected }: EdgeProps<TopoFlowEdge>) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  const binding = data?.binding ?? { kind: 'none' as const };
  const r = useResolvedStatus(binding);
  if (!s || !t) return null;

  const sp = intersection(s, t);
  const tp = intersection(t, s);
  const [path, labelX, labelY] = getBezierPath({
    sourceX: sp.x,
    sourceY: sp.y,
    sourcePosition: sideOf(s, sp),
    targetX: tp.x,
    targetY: tp.y,
    targetPosition: sideOf(t, tp),
    curvature: 0.15,
  });

  const arrow = data?.arrow ?? 'forward';
  const marker = `url(#topo-arrow-${r.state})`;
  const cls = [
    'topo-edge',
    statusClasses(r),
    data?.style === 'dashed' ? 'dashed' : '',
    selected ? 'selected' : '',
  ].join(' ');

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        className={cls}
        markerEnd={arrow !== 'none' ? marker : undefined}
        markerStart={arrow === 'both' ? marker : undefined}
        interactionWidth={18}
      />
      {(data?.label || binding.kind !== 'none') && (
        <EdgeLabelRenderer>
          <div
            className={`topo-edge-label ${statusClasses(r)} nodrag nopan`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            data-testid="topo-edge-label"
            data-state={r.state}
          >
            {binding.kind !== 'none' && <StateBadge state={r.state} size={14} />}
            <HandledIcons status={r.status} size={12} />
            {data?.label && <span>{data.label}</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes: EdgeTypes = { status: memo(StatusEdgeView) };

/** One arrow marker per state, colored by CSS variables. Render once per page. */
export function EdgeMarkers() {
  return (
    <svg style={{ position: 'absolute', width: 0, height: 0 }} aria-hidden>
      <defs>
        {NORMALISED_STATES.map((st) => (
          <marker
            key={st}
            id={`topo-arrow-${st}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" style={{ fill: `var(--st-${st})` }} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}
