import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type EdgeChange,
  type FinalConnectionState,
  type NodeChange,
  type OnBeforeDelete,
} from '@xyflow/react';
import {
  errorMessage,
  isCompleteBinding,
  type MapSummary,
  type MapVersion,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { api, ApiError } from '../api/client';
import { useConfig } from '../hooks/useConfig';
import { useEditorShortcuts } from '../hooks/useEditorShortcuts';
import { useEditorStatuses } from '../hooks/useEditorStatuses';
import { useHistory } from '../hooks/useHistory';
import { useSelectionActions } from '../hooks/useSelectionActions';
import { useIsDark } from '../hooks/useTheme';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';
import {
  DEFAULT_GROUP_SIZE,
  DEFAULT_NODE_SIZE,
  fromFlowEdges,
  nodeSize,
  fromFlowNodes,
  serialiseDoc,
  toFlowEdges,
  toFlowNodes,
  type TopoEdgeData,
  type TopoFlowEdge,
  type TopoFlowNode,
  type TopoNodeData,
} from '../lib/flow';
import { nodeTitle } from '../lib/format';
import { absolutePosition, groupAt, setParent, sortGroupsFirst } from '../lib/groups';
import { uuid } from '../lib/uuid';
import { nodeTypes } from '../components/nodes';
import { edgeTypes, EdgeMarkers } from '../components/StatusEdge';
import { StatusContext, type StatusContextValue } from '../components/StatusContext';
import { DND_MIME, Palette, type PaletteItem } from '../components/Palette';
import { PropertyPanel } from '../components/PropertyPanel';
import { HistoryPanel } from '../components/HistoryPanel';
import { VersionPreview } from '../components/VersionPreview';

interface Snapshot {
  nodes: TopoFlowNode[];
  edges: TopoFlowEdge[];
  name: string;
  description: string;
}

const GRID = 10;
/** Offset between the top-left corner and the centre of a new node. */
const HALF_NODE = { x: DEFAULT_NODE_SIZE.width / 2, y: DEFAULT_NODE_SIZE.height / 2 };
const snapPos = (p: { x: number; y: number }, on: boolean) =>
  on ? { x: Math.round(p.x / GRID) * GRID, y: Math.round(p.y / GRID) * GRID } : p;

export function MapEditorPage() {
  const { id } = useParams();
  const config = useConfig();
  if (!config.canEdit) {
    return (
      <div className="app-message">
        You have read-only access. <Link to={`/maps/${id}`}>Open the live view</Link>
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <Editor key={id} id={id!} />
    </ReactFlowProvider>
  );
}

function Editor({ id }: { id: string }) {
  const config = useConfig();
  const dark = useIsDark();
  const rf = useReactFlow<TopoFlowNode, TopoFlowEdge>();
  const navigate = useNavigate();
  const wrapper = useRef<HTMLDivElement>(null);

  const [map, setMap] = useState<TopoMap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nodes, setNodes] = useState<TopoFlowNode[]>([]);
  const [edges, setEdges] = useState<TopoFlowEdge[]>([]);
  const [savedDoc, setSavedDoc] = useState('');
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [preview, setPreview] = useState<MapVersion | null>(null);
  // Targets for drill-down links (D-37).
  const [otherMaps, setOtherMaps] = useState<MapSummary[]>([]);
  useEffect(() => {
    api
      .listMaps()
      .then((all) => setOtherMaps(all.filter((m) => m.id !== id)))
      .catch(() => undefined);
  }, [id]);

  // --- undo/redo ----------------------------------------------------------
  const stateRef = useRef<Snapshot>({ nodes, edges, name, description });
  stateRef.current = { nodes, edges, name, description };
  const getSnapshot = useCallback((): Snapshot => {
    const s = stateRef.current;
    return {
      ...s,
      nodes: s.nodes.map((n) => ({ ...n, selected: false })),
      edges: s.edges.map((e) => ({ ...e, selected: false })),
    };
  }, []);
  const restore = useCallback((s: Snapshot) => {
    setNodes(s.nodes);
    setEdges(s.edges);
    setName(s.name);
    setDescription(s.description);
  }, []);
  const { record, undo, redo, reset, canUndo, canRedo } = useHistory(getSnapshot, restore);

  // --- load ----------------------------------------------------------------
  const load = useCallback(async () => {
    try {
      const m = await api.getMap(id);
      const fn = toFlowNodes(m.nodes);
      const fe = toFlowEdges(m.edges);
      setMap(m);
      setName(m.name);
      setDescription(m.description ?? '');
      setNodes(fn);
      setEdges(fe);
      setSavedDoc(serialiseDoc({ name: m.name, description: m.description ?? '' }, fn, fe));
      setConflict(false);
      reset();
      requestAnimationFrame(() => {
        if (m.viewport) void rf.setViewport(m.viewport);
        else if (m.nodes.length === 0) void rf.setViewport({ x: 0, y: 0, zoom: 1 });
        else void rf.fitView({ padding: 0.2, maxZoom: 1.2 });
      });
    } catch (e) {
      setLoadError(e instanceof ApiError && e.status === 404 ? 'This map does not exist.' : String(e));
    }
  }, [id, rf, reset]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // --- dirty tracking ------------------------------------------------
  const currentDoc = useMemo(
    () => serialiseDoc({ name, description }, nodes, edges),
    [name, description, nodes, edges],
  );
  const dirty = map !== null && currentDoc !== savedDoc;
  useUnsavedChangesGuard(dirty);

  // --- live status of current bindings -----------------------------
  const bindings = useMemo(
    () => [...nodes.map((n) => n.data.binding), ...edges.map((e) => e.data?.binding ?? { kind: 'none' as const })],
    [nodes, edges],
  );
  const statuses = useEditorStatuses(bindings, config.pollIntervalSec);
  const statusCtx = useMemo<StatusContextValue>(() => ({ statuses, mode: 'edit' }), [statuses]);

  // --- save --------------------------------------------------
  const save = useCallback(async () => {
    if (!map || saving) return;
    const s = stateRef.current;
    if (!s.name.trim()) {
      setMessage({ kind: 'error', text: 'The map needs a name.' });
      return;
    }
    const incomplete = [
      ...s.nodes.filter((n) => !isCompleteBinding(n.data.binding)).map((n) => `"${nodeTitle(n.data.label)}"`),
      ...s.edges.filter((e) => e.data && !isCompleteBinding(e.data.binding)).map(() => 'a connection'),
    ];
    if (incomplete.length) {
      setMessage({
        kind: 'error',
        text: `Finish or remove the Icinga binding of ${incomplete.slice(0, 3).join(', ')}${incomplete.length > 3 ? ' …' : ''} before saving.`,
      });
      return;
    }
    const doc: TopoMap = {
      ...map,
      name: s.name.trim(),
      ...(s.description.trim() ? { description: s.description.trim() } : { description: undefined }),
      nodes: fromFlowNodes(s.nodes),
      edges: fromFlowEdges(s.edges),
      viewport: rf.getViewport(),
    };
    setSaving(true);
    setMessage(null);
    try {
      const saved = await api.saveMap(doc);
      setMap(saved);
      setSavedDoc(serialiseDoc({ name: s.name.trim(), description: s.description.trim() }, s.nodes, s.edges));
      if (s.name !== s.name.trim()) setName(s.name.trim());
      if (s.description !== s.description.trim()) setDescription(s.description.trim());
      setMessage({ kind: 'ok', text: 'Saved' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setMessage({ kind: 'error', text: `Save failed: ${errorMessage(e)}` });
    } finally {
      setSaving(false);
    }
  }, [map, saving, rf]);

  const saveAsCopy = useCallback(async () => {
    const s = stateRef.current;
    try {
      const copy = await api.importMap({
        schemaVersion: 1,
        name: `${s.name.trim() || 'Untitled'} (my version)`,
        ...(s.description.trim() ? { description: s.description.trim() } : {}),
        nodes: fromFlowNodes(s.nodes),
        edges: fromFlowEdges(s.edges),
        viewport: rf.getViewport(),
      });
      setSavedDoc(currentDoc); // allow navigation without the unsaved-changes prompt
      setConflict(false);
      setTimeout(() => navigate(`/maps/${copy.id}/edit`), 0);
    } catch (e) {
      setMessage({ kind: 'error', text: `Could not save a copy: ${errorMessage(e)}` });
    }
  }, [rf, navigate, currentDoc]);

  useEffect(() => {
    if (message?.kind !== 'ok') return;
    const t = setTimeout(() => setMessage(null), 2000);
    return () => clearTimeout(t);
  }, [message]);

  // --- version history ------------------------------------------------------
  const restoreVersion = useCallback(
    async (version: number) => {
      if (!map) return;
      const question = dirty
        ? `Restore version ${version}? Your unsaved changes will be discarded.`
        : `Restore version ${version}? It becomes the current version (this can be undone from the history).`;
      if (!window.confirm(question)) return;
      try {
        await api.restoreVersion(map.id, version, map.updatedAt);
        setPreview(null);
        await load();
        setMessage({ kind: 'ok', text: `Restored version ${version}` });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setConflict(true);
        else setMessage({ kind: 'error', text: `Restore failed: ${errorMessage(e)}` });
      }
    },
    [map, dirty, load],
  );

  // --- canvas handlers -----------------------------------------------------
  const onNodesChange = useCallback((changes: NodeChange<TopoFlowNode>[]) => {
    setNodes((ns) => applyNodeChanges(changes, ns));
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange<TopoFlowEdge>[]) => {
    setEdges((es) => applyEdgeChanges(changes, es));
  }, []);

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      record();
      setEdges((es) => {
        if (es.some((e) => e.source === c.source && e.target === c.target)) return es;
        return [
          ...es.map((e) => ({ ...e, selected: false })),
          {
            id: uuid(),
            type: 'status',
            source: c.source,
            target: c.target,
            selected: true,
            data: { binding: { kind: 'none' }, arrow: 'forward' },
          },
        ];
      });
    },
    [record],
  );

  /** Releasing a connection anywhere on another node (not only on a handle) connects them. */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || !state.fromNode) return;
      const pt = 'changedTouches' in event ? event.changedTouches[0] : event;
      if (!pt) return;
      const el = document.elementFromPoint(pt.clientX, pt.clientY)?.closest('.react-flow__node');
      const target = el?.getAttribute('data-id');
      if (target && target !== state.fromNode.id) {
        onConnect({ source: state.fromNode.id, target, sourceHandle: null, targetHandle: null });
      }
    },
    [onConnect],
  );

  const onBeforeDelete: OnBeforeDelete<TopoFlowNode, TopoFlowEdge> = useCallback(
    async ({ nodes: del, edges: delEdges }) => {
      record();
      // Deleting a group keeps its (unselected) children: detach them instead.
      const deletedGroups = new Set(del.filter((n) => n.type === 'group').map((n) => n.id));
      const orphan = (n: TopoFlowNode) => !!n.parentId && deletedGroups.has(n.parentId) && !n.selected;
      const keep = del.filter((n) => !orphan(n));
      if (keep.length !== del.length) {
        setNodes((ns) => ns.map((n) => (orphan(n) ? setParent(n, null, ns) : n)));
      }
      const keepIds = new Set(keep.map((n) => n.id));
      return {
        nodes: keep,
        edges: delEdges.filter((e) => e.selected || keepIds.has(e.source) || keepIds.has(e.target)),
      };
    },
    [record],
  );

  const onNodeDragStart = useCallback(() => record(), [record]);

  /** Dropping a node inside a group puts it in that group; dragging it out removes it. */
  const onNodeDragStop = useCallback((_e: unknown, _n: TopoFlowNode, dragged: TopoFlowNode[]) => {
    setNodes((ns) => {
      let next = ns;
      for (const d of dragged) {
        if (d.type === 'group') continue;
        const cur = next.find((n) => n.id === d.id);
        if (!cur) continue;
        const abs = absolutePosition(cur, next);
        const { width, height } = nodeSize(cur);
        const target = groupAt({ x: abs.x + width / 2, y: abs.y + height / 2 }, next, cur.id);
        const newParent = target?.id ?? null;
        if (newParent !== (cur.parentId ?? null)) {
          next = next.map((n) => (n.id === cur.id ? setParent(n, newParent, next) : n));
        }
      }
      return next === ns ? ns : sortGroupsFirst(next);
    });
  }, []);

  const addItem = useCallback(
    (item: PaletteItem, at?: { x: number; y: number }) => {
      record();
      const rect = wrapper.current?.getBoundingClientRect();
      const centre = rect
        ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
        : { x: 0, y: 0 };
      const pos = snapPos(at ?? { x: centre.x - HALF_NODE.x, y: centre.y - HALF_NODE.y }, snapToGrid);
      const data: TopoNodeData = {
        kind: item.kind,
        label: item.kind === 'object' ? item.label : item.kind === 'group' ? 'Group' : 'Text',
        binding: { kind: 'none' },
        ...(item.icon ? { icon: item.icon } : {}),
      };
      let node: TopoFlowNode = { id: uuid(), type: item.kind, position: pos, data, selected: true };
      if (item.kind === 'group') {
        node = { ...node, width: DEFAULT_GROUP_SIZE.width, height: DEFAULT_GROUP_SIZE.height, zIndex: -1 };
      }
      setNodes((ns) => {
        const base = ns.map((n) => ({ ...n, selected: false }));
        if (item.kind !== 'group') {
          const g = groupAt({ x: pos.x + HALF_NODE.x, y: pos.y + HALF_NODE.y }, base);
          if (g) node = setParent(node, g.id, base);
        }
        return sortGroupsFirst([...base, node]);
      });
      setEdges((es) => es.map((e) => ({ ...e, selected: false })));
    },
    [record, rf, snapToGrid],
  );

  const onDragOver = useCallback((e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DND_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);
  const onDrop = useCallback(
    (e: DragEvent) => {
      const raw = e.dataTransfer.getData(DND_MIME);
      if (!raw) return;
      e.preventDefault();
      const item = JSON.parse(raw) as PaletteItem;
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addItem(item, { x: p.x - HALF_NODE.x, y: p.y - HALF_NODE.y });
    },
    [rf, addItem],
  );

  // --- property panel --------------------------------------------------------
  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);
  const selectionCount = selectedNodes.length + selectedEdges.length;
  const groups = useMemo(() => nodes.filter((n) => n.type === 'group'), [nodes]);

  const onNodeChange = useCallback(
    (nid: string, patch: Partial<TopoNodeData>) => {
      record(`node:${nid}:${Object.keys(patch).join(',')}`);
      setNodes((ns) => ns.map((n) => (n.id === nid ? { ...n, data: { ...n.data, ...patch } } : n)));
    },
    [record],
  );
  const onNodeParent = useCallback(
    (nid: string, parentId: string | null) => {
      record();
      setNodes((ns) => sortGroupsFirst(ns.map((n) => (n.id === nid ? setParent(n, parentId, ns) : n))));
    },
    [record],
  );
  const onEdgeChange = useCallback(
    (eid: string, patch: Partial<TopoEdgeData>) => {
      record(`edge:${eid}:${Object.keys(patch).join(',')}`);
      setEdges((es) =>
        es.map((e) => (e.id === eid ? { ...e, data: { ...(e.data ?? { binding: { kind: 'none' } }), ...patch } } : e)),
      );
    },
    [record],
  );
  const deleteSelection = useCallback(() => {
    void rf.deleteElements({ nodes: selectedNodes, edges: selectedEdges });
  }, [rf, selectedNodes, selectedEdges]);

  // --- copy / paste / duplicate / select all / align / distribute ---------
  const { copySelection, paste, duplicateSelection, selectAll, arrange } = useSelectionActions(
    stateRef,
    setNodes,
    setEdges,
    record,
  );

  // --- keyboard shortcuts ---------------------------------------------------
  useEditorShortcuts(
    {
      save: () => void save(),
      undo,
      redo,
      copy: copySelection,
      remove: deleteSelection,
      paste,
      duplicate: duplicateSelection,
      selectAll,
      hasSelection: () => stateRef.current.nodes.some((n) => n.selected),
    },
    !preview, // the canvas underneath a version preview is not being edited
  );

  if (loadError) {
    return (
      <div className="app-message">
        {loadError} <Link to="/">Back to all maps</Link>
      </div>
    );
  }

  return (
    <div className="editor-page">
      <div className="toolbar">
        <Link to="/" className="button ghost" title="All maps">
          ← Maps
        </Link>
        <input
          className="map-name-input"
          value={name}
          onChange={(e) => {
            record('name');
            setName(e.target.value);
          }}
          aria-label="Map name"
          data-testid="map-name"
        />
        <input
          className="map-desc-input"
          value={description}
          placeholder="Description"
          onChange={(e) => {
            record('description');
            setDescription(e.target.value);
          }}
          aria-label="Map description"
        />
        <span className="spacer" />
        <label className="check" title="Snap nodes to a 10 px grid">
          <input type="checkbox" checked={snapToGrid} onChange={(e) => setSnapToGrid(e.target.checked)} /> Snap
        </label>
        <button type="button" className="ghost" onClick={undo} disabled={!canUndo} title="Undo (Ctrl/Cmd+Z)">
          Undo
        </button>
        <button type="button" className="ghost" onClick={redo} disabled={!canRedo} title="Redo (Ctrl/Cmd+Shift+Z)">
          Redo
        </button>
        <button
          type="button"
          className={`ghost ${showHistory ? 'active' : ''}`}
          onClick={() => {
            setShowHistory((v) => !v);
            setPreview(null);
          }}
          aria-pressed={showHistory}
          data-testid="history-toggle"
        >
          History
        </button>
        <span className={`save-state ${dirty ? 'dirty' : ''}`} data-testid="save-state">
          {saving
            ? 'Saving…'
            : dirty
              ? '● Unsaved changes'
              : message?.kind === 'ok'
                ? `✓ ${message.text}`
                : 'All changes saved'}
        </span>
        <button
          type="button"
          className="primary"
          onClick={() => void save()}
          disabled={saving || !map}
          title="Save (Ctrl/Cmd+S)"
          data-testid="save"
        >
          Save
        </button>
        <Link to={`/maps/${id}`} className="button" title="Open live view">
          View
        </Link>
      </div>

      {conflict && (
        <div className="banner error" role="alert" data-testid="conflict">
          <strong>Conflict:</strong> this map was changed elsewhere since you opened it. Your changes were not saved.
          <span className="banner-actions">
            <button type="button" onClick={() => void saveAsCopy()}>
              Save mine as a copy
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (window.confirm('Discard your changes and load the latest version?')) void load();
              }}
            >
              Discard mine and reload
            </button>
          </span>
        </div>
      )}
      {message?.kind === 'error' && (
        <div className="banner error" role="alert">
          {message.text}
        </div>
      )}

      <div className="editor-body">
        <Palette onAdd={(item) => addItem(item)} />
        <div className="canvas" ref={wrapper} onDragOver={onDragOver} onDrop={onDrop} data-testid="canvas">
          <EdgeMarkers />
          <StatusContext.Provider value={statusCtx}>
            <ReactFlow<TopoFlowNode, TopoFlowEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onConnectEnd={onConnectEnd}
              connectionRadius={30}
              onBeforeDelete={onBeforeDelete}
              onNodeDragStart={onNodeDragStart}
              onNodeDragStop={onNodeDragStop}
              onSelectionDragStart={onNodeDragStart}
              onSelectionDragStop={(e, ns) => onNodeDragStop(e, ns[0]!, ns)}
              connectionMode={ConnectionMode.Loose}
              snapToGrid={snapToGrid}
              snapGrid={[GRID, GRID]}
              deleteKeyCode={['Delete', 'Backspace']}
              multiSelectionKeyCode={['Meta', 'Control']}
              selectionKeyCode="Shift"
              colorMode={dark ? 'dark' : 'light'}
              minZoom={0.1}
              maxZoom={3}
              onlyRenderVisibleElements={nodes.length > 150}
            >
              <Background variant={BackgroundVariant.Dots} gap={GRID * 2} size={1} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable className="minimap" />
            </ReactFlow>
          </StatusContext.Provider>
          {preview && (
            <VersionPreview
              version={preview}
              dark={dark}
              canRestore={preview.snapshot.updatedAt !== map?.updatedAt}
              onRestore={() => void restoreVersion(preview.version)}
              onClose={() => setPreview(null)}
            />
          )}
        </div>
        {showHistory && map ? (
          <HistoryPanel
            mapId={map.id}
            revision={map.updatedAt}
            previewVersion={preview?.version ?? null}
            onPreview={setPreview}
            onRestore={(v) => void restoreVersion(v)}
            onClose={() => {
              setShowHistory(false);
              setPreview(null);
            }}
          />
        ) : (
          <StatusContext.Provider value={statusCtx}>
            <PropertyPanel
              node={selectedNodes.length === 1 && selectedEdges.length === 0 ? selectedNodes[0]! : null}
              edge={selectedEdges.length === 1 && selectedNodes.length === 0 ? selectedEdges[0]! : null}
              groups={groups}
              maps={otherMaps}
              selectionCount={selectionCount}
              onNodeChange={onNodeChange}
              onNodeParent={onNodeParent}
              onEdgeChange={onEdgeChange}
              onDelete={deleteSelection}
              onDuplicate={duplicateSelection}
              selectedNodeCount={selectedNodes.length}
              onAlign={(mode) => arrange({ align: mode })}
              onDistribute={(axis) => arrange({ distribute: axis })}
            />
          </StatusContext.Provider>
        )}
      </div>
    </div>
  );
}
