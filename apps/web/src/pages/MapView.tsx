import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import {
  mapBindings,
  SEVERITY_ORDER,
  STATE_LABELS,
  type IcingaBinding,
  type NormalisedState,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { api, ApiError } from '../api/client';
import { useConfig } from '../hooks/useConfig';
import { useStatusStream } from '../hooks/useStatusStream';
import { useIsDark } from '../hooks/useTheme';
import { useNow } from '../hooks/useNow';
import { usePersistentFlag } from '../hooks/usePersistentFlag';
import { toFlowEdges, toFlowNodes, type TopoFlowEdge, type TopoFlowNode } from '../lib/flow';
import { edgeTitle, icingaWebLink, nodeTitle, relativeTime } from '../lib/format';
import { impactedNodes } from '../lib/impact';
import { collectProblems, type Problem } from '../lib/problems';
import { nodeTypes } from '../components/nodes';
import { edgeTypes, EdgeMarkers } from '../components/StatusEdge';
import { resolveStatus, StatusContext, type StatusContextValue } from '../components/StatusContext';
import { StateBadge } from '../components/StateBadge';
import { StatusTooltip, type TooltipTarget } from '../components/StatusTooltip';
import { ProblemList } from '../components/ProblemList';

export function MapViewPage() {
  const { id } = useParams();
  return (
    <ReactFlowProvider>
      <Viewer key={id} id={id!} />
    </ReactFlowProvider>
  );
}

function Viewer({ id }: { id: string }) {
  const config = useConfig();
  const dark = useIsDark();
  const rf = useReactFlow<TopoFlowNode, TopoFlowEdge>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const kiosk = params.get('kiosk') === '1';
  const rotateSec = Number(params.get('rotate') ?? 0);
  const location = useLocation();
  /** Set when we got here by drill-down, for the "back" button (D-37). */
  const from = (location.state as { from?: { id: string; name: string } } | null)?.from ?? null;

  // Problem list and impact highlighting: remembered per browser; kiosk mode uses URL flags.
  const [problemsPref, setProblemsPref] = usePersistentFlag('problems', true);
  const [impactPref, setImpactPref] = usePersistentFlag('impact', true);
  const showProblems = kiosk ? params.get('problems') === '1' : problemsPref;
  const showImpact = kiosk ? params.get('impact') !== '0' : impactPref;
  const [highlight, setHighlight] = useState<string | null>(null);

  const [map, setMap] = useState<TopoMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stream = useStatusStream(id);
  const [tooltip, setTooltip] = useState<TooltipTarget | null>(null);
  const now = useNow();

  // Load the map, and reload it when the server says it changed.
  // Transient failures are retried (a wall display must recover on its own); a
  // response for an outdated request is ignored.
  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = (attempt: number) => {
      api
        .getMap(id)
        .then((m) => {
          if (cancelled) return;
          setMap(m);
          setError(null);
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          const missing = e instanceof ApiError && e.status === 404;
          setError(missing ? 'This map does not exist (any more).' : `Could not load the map: ${String(e)}. Retrying…`);
          if (!missing) retry = setTimeout(() => load(attempt + 1), Math.min(30_000, 2000 * 2 ** attempt));
        });
    };
    load(0);
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [id, stream.mapVersion]);

  // React Flow must be able to write measured sizes back (needed by the floating edges).
  const [nodes, setNodes, onNodesChange] = useNodesState<TopoFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<TopoFlowEdge>([]);
  useEffect(() => {
    setNodes(map ? toFlowNodes(map.nodes) : []);
    setEdges(map ? toFlowEdges(map.edges) : []);
  }, [map, setNodes, setEdges]);

  const problems = useMemo(() => (map ? collectProblems(map, stream.statuses) : []), [map, stream.statuses]);
  const impact = useMemo(
    () => (map && showImpact ? impactedNodes(map, stream.statuses) : new Map<string, string[]>()),
    [map, stream.statuses, showImpact],
  );
  const statusCtx = useMemo<StatusContextValue>(
    () => ({ statuses: stream.statuses, mode: 'view', impact, highlight }),
    [stream.statuses, impact, highlight],
  );

  // Names of maps that nodes link to (drill-down tooltips).
  const [mapNames, setMapNames] = useState<Map<string, string>>(new Map());
  const hasLinks = !!map?.nodes.some((n) => n.linkMapId);
  useEffect(() => {
    if (!hasLinks) return;
    let cancelled = false;
    api
      .listMaps()
      .then((all) => !cancelled && setMapNames(new Map(all.map((m) => [m.id, m.name]))))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasLinks, id]);

  const pickProblem = useCallback(
    (p: Problem) => {
      void rf.fitView({ nodes: p.focus.map((nid) => ({ id: nid })), padding: 0.5, duration: 400, maxZoom: 1.5 });
      setHighlight(p.element === 'node' ? p.elementId : (p.focus[0] ?? null));
    },
    [rf],
  );
  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), 2000);
    return () => clearTimeout(t);
  }, [highlight]);

  // Fit to screen on load, and on resize in kiosk mode.
  useEffect(() => {
    if (!map) return;
    const fit = () => void rf.fitView({ padding: 0.12, duration: 0, maxZoom: kiosk ? 2 : 1.5 });
    const t = setTimeout(fit, 50);
    if (!kiosk) return () => clearTimeout(t);
    window.addEventListener('resize', fit);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', fit);
    };
  }, [map, rf, kiosk]);

  // Cycle through all maps.
  useEffect(() => {
    if (!rotateSec || rotateSec < 5) return;
    // An interval, so a failed attempt (network blip) is simply retried next time.
    const t = setInterval(() => {
      api
        .listMaps()
        .then((maps) => {
          if (maps.length < 2) return;
          const i = maps.findIndex((m) => m.id === id);
          const next = maps[(i + 1) % maps.length]!;
          navigate(`/maps/${next.id}?${params.toString()}`);
        })
        .catch(() => undefined);
    }, rotateSec * 1000);
    return () => clearInterval(t);
  }, [rotateSec, id, navigate, params]);

  // Counts per state over bound elements.
  const counts = useMemo(() => {
    const c = new Map<NormalisedState, number>();
    if (!map) return c;
    for (const b of mapBindings(map)) {
      if (b.kind === 'none') continue;
      const r = resolveStatus(stream.statuses, b);
      if (r.loading) continue;
      c.set(r.state, (c.get(r.state) ?? 0) + 1);
    }
    return c;
  }, [map, stream.statuses]);

  // Hover tooltip and click-through.
  // No hover on touch screens (D-40).
  const touch = useMemo(() => window.matchMedia?.('(hover: none)').matches ?? false, []);
  const showTooltip = useCallback(
    (
      e: MouseEvent,
      title: string,
      binding: IcingaBinding,
      extra: Pick<TooltipTarget, 'mapLink' | 'affectedBy'> = {},
    ) => {
      setTooltip({
        title,
        binding,
        resolved: resolveStatus(stream.statuses, binding),
        x: e.clientX,
        y: e.clientY,
        link: icingaWebLink(config.icingaWebUrl, binding),
        touch,
        ...extra,
      });
    },
    [stream.statuses, config.icingaWebUrl, touch],
  );
  const onNodeHover = useCallback(
    (e: MouseEvent, n: Node) => {
      const node = n as TopoFlowNode;
      const link = node.data.linkMapId;
      if (node.type === 'label' && !link) return;
      showTooltip(e, nodeTitle(node.data.label), node.data.binding, {
        mapLink: link ? (mapNames.get(link) ?? 'missing map') : null,
        affectedBy: impact.get(node.id) ?? [],
      });
    },
    [showTooltip, mapNames, impact],
  );
  const onEdgeHover = useCallback(
    (e: MouseEvent, ed: Edge) => {
      const edge = ed as TopoFlowEdge;
      const title = edgeTitle(
        { source: edge.source, target: edge.target, label: edge.data?.label },
        (nid) => map?.nodes.find((n) => n.id === nid)?.label,
      );
      showTooltip(e, title, edge.data?.binding ?? { kind: 'none' });
    },
    [showTooltip, map],
  );
  const open = useCallback(
    (binding: IcingaBinding | undefined) => {
      const link = binding ? icingaWebLink(config.icingaWebUrl, binding) : null;
      if (link) window.open(link, '_blank', 'noopener,noreferrer');
    },
    [config.icingaWebUrl],
  );

  // Touch screens have no hover: the first tap shows the details, a second tap
  // on the same element opens it (D-40).
  const [tapped, setTapped] = useState<string | null>(null);
  const firstTap = useCallback(
    (elementId: string, show: () => void): boolean => {
      if (!touch || tapped === elementId) return false;
      setTapped(elementId);
      show();
      return true;
    },
    [touch, tapped],
  );

  // Drill-down nodes open their map; everything else opens Icinga Web.
  const onNodeClick = useCallback(
    (e: MouseEvent, node: TopoFlowNode) => {
      if (firstTap(node.id, () => onNodeHover(e, node))) return;
      const target = node.data.linkMapId;
      if (!target) return open(node.data.binding);
      setTooltip(null);
      navigate(`/maps/${target}${kiosk ? '?kiosk=1' : ''}`, {
        state: { from: { id, name: map?.name ?? 'previous map' } },
      });
    },
    [open, navigate, kiosk, id, map?.name, firstTap, onNodeHover],
  );
  const onEdgeClick = useCallback(
    (e: MouseEvent, edge: TopoFlowEdge) => {
      if (firstTap(edge.id, () => onEdgeHover(e, edge))) return;
      open(edge.data?.binding);
    },
    [firstTap, onEdgeHover, open],
  );

  if (error) {
    return (
      <div className="app-message">
        {error} {!kiosk && <Link to="/">Back to all maps</Link>}
      </div>
    );
  }

  const meta = stream.meta;
  const banner = !stream.connected
    ? { cls: 'warn', text: 'Connection to the server lost — reconnecting…' }
    : meta?.stale
      ? {
          cls: 'error',
          text: `Status data is stale: no fresh data from Icinga since ${relativeTime(meta.lastSuccessAt, now)}${meta.lastError ? ` (${meta.lastError})` : ''}. Showing last known state.`,
        }
      : meta?.lastError
        ? { cls: 'warn', text: `Icinga is not responding (${meta.lastError}). Retrying…` }
        : null;

  return (
    <div className={`view-page ${kiosk ? 'kiosk' : ''}`}>
      <header className="view-header">
        {!kiosk && (
          <Link to="/" className="button ghost" title="All maps">
            ← Maps
          </Link>
        )}
        {from && (
          <button type="button" className="ghost" onClick={() => navigate(-1)} data-testid="drill-back">
            ← {from.name}
          </button>
        )}
        <h1 className="view-title" data-testid="view-title">
          {map?.name ?? '…'}
        </h1>
        <div className="state-counts" data-testid="state-counts">
          {SEVERITY_ORDER.filter((s) => counts.get(s)).map((s) => (
            <span key={s} className={`state-count st-${s}`} title={STATE_LABELS[s]} data-state={s}>
              <StateBadge state={s} size={16} />
              {counts.get(s)} <span className="state-count-label">{STATE_LABELS[s]}</span>
            </span>
          ))}
        </div>
        <span className="spacer" />
        {meta?.live && stream.connected && !meta.stale ? (
          <span
            className="live-indicator"
            data-testid="last-update"
            title="Connected to Icinga's event stream: changes appear within about a second"
          >
            ● Live
          </span>
        ) : (
          <span
            className="last-update muted"
            data-testid="last-update"
            title={`Polling every ${meta?.pollIntervalSec ?? '?'} s`}
          >
            Updated {meta?.lastSuccessAt ? relativeTime(meta.lastSuccessAt, now) : '—'}
          </span>
        )}
        {!kiosk && (
          <>
            <button
              type="button"
              className={`ghost ${showProblems ? 'active' : ''}`}
              aria-pressed={showProblems}
              onClick={() => setProblemsPref(!showProblems)}
              title="Show or hide the list of current problems"
              data-testid="toggle-problems"
            >
              Problems{problems.length > 0 ? ` (${problems.length})` : ''}
            </button>
            <button
              type="button"
              className={`ghost ${showImpact ? 'active' : ''}`}
              aria-pressed={showImpact}
              onClick={() => setImpactPref(!showImpact)}
              title="Outline nodes that depend on something that is down"
              data-testid="toggle-impact"
            >
              Impact
            </button>
            <button type="button" className="ghost" onClick={() => void rf.fitView({ padding: 0.12, duration: 300 })}>
              Fit
            </button>
            <Link to={`/maps/${id}?kiosk=1`} className="button ghost" title="Kiosk mode for wall displays">
              Kiosk
            </Link>
            {config.canEdit && (
              <Link to={`/maps/${id}/edit`} className="button" data-testid="edit-link">
                Edit
              </Link>
            )}
          </>
        )}
      </header>
      {banner && (
        <div className={`banner ${banner.cls}`} role="status" data-testid="stale-banner">
          {banner.text}
        </div>
      )}
      <div className="view-body">
        <div className="canvas">
          <EdgeMarkers />
          <StatusContext.Provider value={statusCtx}>
            <ReactFlow<TopoFlowNode, TopoFlowEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              connectionMode={ConnectionMode.Loose}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              edgesFocusable={false}
              nodesFocusable={false}
              colorMode={dark ? 'dark' : 'light'}
              minZoom={0.1}
              maxZoom={3}
              onlyRenderVisibleElements={nodes.length > 150}
              onNodeMouseEnter={onNodeHover}
              onNodeMouseMove={onNodeHover}
              onNodeMouseLeave={() => !touch && setTooltip(null)}
              onEdgeMouseEnter={onEdgeHover}
              onEdgeMouseMove={onEdgeHover}
              onEdgeMouseLeave={() => !touch && setTooltip(null)}
              onNodeClick={(e, n) => onNodeClick(e, n as TopoFlowNode)}
              onEdgeClick={(e, ed) => onEdgeClick(e, ed as TopoFlowEdge)}
              onPaneClick={() => {
                setTooltip(null);
                setTapped(null);
              }}
              className={config.icingaWebUrl ? 'clickable' : 'links-clickable'}
              panOnDrag={!kiosk}
              zoomOnScroll={!kiosk}
            >
              {!kiosk && <Background variant={BackgroundVariant.Dots} gap={20} size={1} />}
              {!kiosk && <Controls showInteractive={false} />}
            </ReactFlow>
          </StatusContext.Provider>
          <StatusTooltip target={tooltip} />
        </div>
        {showProblems && (
          <ProblemList
            problems={problems}
            now={now}
            onPick={pickProblem}
            {...(kiosk ? {} : { onClose: () => setProblemsPref(false) })}
          />
        )}
      </div>
    </div>
  );
}
