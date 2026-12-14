import { memo } from 'react';
import { Handle, NodeResizer, Position, type NodeProps, type NodeTypes } from '@xyflow/react';
import type { TopoFlowNode } from '../lib/flow';
import { bindingLabel, nodeTitle } from '../lib/format';
import { MapLinkIcon, NodeIconSvg } from './icons';
import { HandledIcons, StateBadge } from './StateBadge';
import { statusClasses, useResolvedStatus, useCanvasMode, useNodeDecoration } from './StatusContext';

const SIDES = [
  { id: 'top', position: Position.Top },
  { id: 'right', position: Position.Right },
  { id: 'bottom', position: Position.Bottom },
  { id: 'left', position: Position.Left },
] as const;

/** Handles on all four sides. With ConnectionMode.Loose each works as source and target. */
function Handles() {
  const mode = useCanvasMode();
  return (
    <>
      {SIDES.map((s) => (
        <Handle key={s.id} id={s.id} type="source" position={s.position} isConnectable={mode === 'edit'} />
      ))}
    </>
  );
}

function LinkMarker({ to }: { to?: string }) {
  if (!to) return null;
  return (
    <span className="topo-link-marker" title="Opens another map" data-testid="map-link-marker">
      <MapLinkIcon size={12} />
    </span>
  );
}

function ObjectNodeView({ id, data, selected }: NodeProps<TopoFlowNode>) {
  const r = useResolvedStatus(data.binding);
  const decoration = useNodeDecoration(id);
  return (
    <div
      className={`topo-node ${statusClasses(r)} ${decoration} ${selected ? 'selected' : ''}`}
      data-testid="topo-node"
      data-state={r.state}
    >
      <Handles />
      <div className="topo-node-icon">
        <NodeIconSvg icon={data.icon ?? 'generic'} size={26} />
      </div>
      <div className="topo-node-text">
        <div className="topo-node-label">{nodeTitle(data.label)}</div>
        {data.binding.kind !== 'none' && <div className="topo-node-binding">{bindingLabel(data.binding)}</div>}
      </div>
      <div className="topo-node-badges">
        <HandledIcons status={r.status} />
        <StateBadge state={r.state} />
      </div>
      <LinkMarker to={data.linkMapId} />
    </div>
  );
}

function GroupNodeView({ id, data, selected }: NodeProps<TopoFlowNode>) {
  const mode = useCanvasMode();
  const r = useResolvedStatus(data.binding);
  const decoration = useNodeDecoration(id);
  const bound = data.binding.kind !== 'none';
  return (
    <div
      className={`topo-group ${bound ? statusClasses(r) : ''} ${decoration} ${selected ? 'selected' : ''}`}
      data-testid="topo-group"
      data-state={r.state}
    >
      {mode === 'edit' && <NodeResizer isVisible={selected} minWidth={120} minHeight={80} />}
      <Handles />
      <div className="topo-group-header">
        <span className="topo-group-label">{data.label}</span>
        <LinkMarker to={data.linkMapId} />
        {bound && (
          <span className="topo-node-badges">
            <HandledIcons status={r.status} />
            <StateBadge state={r.state} size={16} />
          </span>
        )}
      </div>
    </div>
  );
}

function LabelNodeView({ data, selected }: NodeProps<TopoFlowNode>) {
  return (
    <div
      className={`topo-label ${data.linkMapId ? 'linked' : ''} ${selected ? 'selected' : ''}`}
      data-testid="topo-label"
    >
      {data.label || 'Text'}
      <LinkMarker to={data.linkMapId} />
    </div>
  );
}

export const nodeTypes: NodeTypes = {
  object: memo(ObjectNodeView),
  group: memo(GroupNodeView),
  label: memo(LabelNodeView),
};
