import {
  NODE_ICONS,
  type EdgeBinding,
  type IcingaBinding,
  type MapSummary,
  type NodeIcon,
} from '@icinga-monitoring-map/shared';
import type { TopoEdgeData, TopoFlowEdge, TopoFlowNode, TopoNodeData } from '../lib/flow';
import type { AlignMode, Axis } from '../lib/arrange';
import { BindingPicker } from './BindingPicker';

interface Props {
  node: TopoFlowNode | null;
  edge: TopoFlowEdge | null;
  groups: TopoFlowNode[];
  /** Other maps, as drill-down targets. */
  maps: Pick<MapSummary, 'id' | 'name'>[];
  selectionCount: number;
  onNodeChange: (id: string, patch: Partial<TopoNodeData>) => void;
  onNodeParent: (id: string, parentId: string | null) => void;
  onEdgeChange: (id: string, patch: Partial<TopoEdgeData>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: Axis) => void;
  /** Selected nodes (alignment needs at least two). */
  selectedNodeCount: number;
}

const ALIGN_BUTTONS: { mode: AlignMode; label: string; title: string }[] = [
  { mode: 'left', label: '⇤ Left', title: 'Align left edges' },
  { mode: 'center', label: '↔ Center', title: 'Align horizontal centres' },
  { mode: 'right', label: 'Right ⇥', title: 'Align right edges' },
  { mode: 'top', label: '⤒ Top', title: 'Align top edges' },
  { mode: 'middle', label: '↕ Middle', title: 'Align vertical centres' },
  { mode: 'bottom', label: '⤓ Bottom', title: 'Align bottom edges' },
];

/** Label, icon, style, arrow and binding of the selected element. */
export function PropertyPanel({
  node,
  edge,
  groups,
  maps,
  selectionCount,
  onNodeChange,
  onNodeParent,
  onEdgeChange,
  onDelete,
  onDuplicate,
  onAlign,
  onDistribute,
  selectedNodeCount,
}: Props) {
  if (selectionCount > 1) {
    return (
      <aside className="property-panel" data-testid="property-panel">
        <div className="panel-title">{selectionCount} elements selected</div>
        {selectedNodeCount >= 2 && (
          <>
            <div className="field-label">Align</div>
            <div className="tool-grid" data-testid="align-tools">
              {ALIGN_BUTTONS.map((b) => (
                <button
                  key={b.mode}
                  type="button"
                  title={b.title}
                  onClick={() => onAlign(b.mode)}
                  data-testid={`align-${b.mode}`}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="field-label">Distribute evenly</div>
            <div className="tool-grid two">
              <button
                type="button"
                disabled={selectedNodeCount < 3}
                title="Equal horizontal gaps (needs 3 or more nodes)"
                onClick={() => onDistribute('horizontal')}
                data-testid="distribute-horizontal"
              >
                ↔ Horizontally
              </button>
              <button
                type="button"
                disabled={selectedNodeCount < 3}
                title="Equal vertical gaps (needs 3 or more nodes)"
                onClick={() => onDistribute('vertical')}
                data-testid="distribute-vertical"
              >
                ↕ Vertically
              </button>
            </div>
          </>
        )}
        <p className="muted small">
          Drag to move them together. Ctrl/Cmd+C copies, Ctrl/Cmd+D duplicates, Delete removes.
        </p>
        <button type="button" onClick={onDuplicate} className="full" data-testid="duplicate-selection">
          Duplicate selection
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          Delete selection
        </button>
      </aside>
    );
  }

  if (node) {
    const d = node.data;
    return (
      <aside className="property-panel" data-testid="property-panel">
        <div className="panel-title">{d.kind === 'object' ? 'Node' : d.kind === 'group' ? 'Group' : 'Text label'}</div>
        <label className="field">
          <span>{d.kind === 'label' ? 'Text' : 'Label'}</span>
          {d.kind === 'label' ? (
            <textarea
              value={d.label}
              rows={3}
              onChange={(e) => onNodeChange(node.id, { label: e.target.value })}
              data-testid="prop-label"
            />
          ) : (
            <input
              type="text"
              value={d.label}
              onChange={(e) => onNodeChange(node.id, { label: e.target.value })}
              data-testid="prop-label"
            />
          )}
        </label>
        {d.kind === 'object' && (
          <label className="field">
            <span>Icon</span>
            <select
              value={d.icon ?? 'generic'}
              onChange={(e) => onNodeChange(node.id, { icon: e.target.value as NodeIcon })}
            >
              {NODE_ICONS.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </label>
        )}
        {d.kind !== 'group' && groups.length > 0 && (
          <label className="field">
            <span>Inside group</span>
            <select value={node.parentId ?? ''} onChange={(e) => onNodeParent(node.id, e.target.value || null)}>
              <option value="">(none)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.data.label || 'Untitled group'}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Opens map (drill-down)</span>
          <select
            value={d.linkMapId ?? ''}
            onChange={(e) => onNodeChange(node.id, { linkMapId: e.target.value || undefined })}
            data-testid="prop-link-map"
          >
            <option value="">(none: click opens Icinga Web)</option>
            {d.linkMapId && !maps.some((m) => m.id === d.linkMapId) && (
              <option value={d.linkMapId}>(missing map)</option>
            )}
            {maps.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        {d.kind !== 'label' && (
          <BindingPicker
            value={d.binding}
            allowHost
            onChange={(b: IcingaBinding) => onNodeChange(node.id, { binding: b })}
          />
        )}
        <button type="button" className="full" onClick={onDuplicate} title="Duplicate (Ctrl/Cmd+D)">
          Duplicate {d.kind === 'group' ? 'group with contents' : 'node'}
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          Delete {d.kind === 'group' ? 'group' : 'node'}
        </button>
      </aside>
    );
  }

  if (edge) {
    const d = edge.data ?? { binding: { kind: 'none' as const } };
    return (
      <aside className="property-panel" data-testid="property-panel">
        <div className="panel-title">Connection</div>
        <label className="field">
          <span>Label</span>
          <input
            type="text"
            value={d.label ?? ''}
            placeholder="e.g. HTTPS :443"
            onChange={(e) => onEdgeChange(edge.id, { label: e.target.value || undefined })}
            data-testid="prop-edge-label"
          />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Line</span>
            <select
              value={d.style ?? 'solid'}
              onChange={(e) => onEdgeChange(edge.id, { style: e.target.value as 'solid' | 'dashed' })}
            >
              <option value="solid">solid</option>
              <option value="dashed">dashed</option>
            </select>
          </label>
          <label className="field">
            <span>Arrow</span>
            <select
              value={d.arrow ?? 'forward'}
              onChange={(e) => onEdgeChange(edge.id, { arrow: e.target.value as 'none' | 'forward' | 'both' })}
            >
              <option value="forward">forward</option>
              <option value="both">both</option>
              <option value="none">none</option>
            </select>
          </label>
        </div>
        <BindingPicker
          value={d.binding}
          allowHost={false}
          onChange={(b) => onEdgeChange(edge.id, { binding: b as EdgeBinding })}
        />
        <p className="muted small">
          Bind to a service that tests this connection, e.g. <code>backend01!db-connection</code>. Unbound connections
          stay neutral.
        </p>
        <button type="button" className="danger" onClick={onDelete}>
          Delete connection
        </button>
      </aside>
    );
  }

  return (
    <aside className="property-panel">
      <div className="panel-title">Properties</div>
      <p className="muted small">Select a node or connection to edit it.</p>
      <ul className="help-list small muted">
        <li>Drag from a node’s edge handle to another node to connect them.</li>
        <li>Shift + drag on the canvas to box-select; Ctrl/Cmd + click to add to the selection.</li>
        <li>Delete removes the selection. Ctrl/Cmd+Z / Shift+Z undo and redo.</li>
        <li>
          Ctrl/Cmd+C, X, V copy, cut and paste (also into other maps); Ctrl/Cmd+D duplicates; Ctrl/Cmd+A selects all.
        </li>
        <li>Select two or more nodes to align or distribute them.</li>
        <li>Drop a node inside a group to put it in that group.</li>
      </ul>
    </aside>
  );
}
