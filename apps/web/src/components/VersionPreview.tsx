import { useEffect } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import type { MapVersion } from '@icinga-monitoring-map/shared';
import { toFlowEdges, toFlowNodes, type TopoFlowEdge, type TopoFlowNode } from '../lib/flow';
import { relativeTime } from '../lib/format';
import { nodeTypes } from './nodes';
import { edgeTypes } from './StatusEdge';
import { StatusContext } from './StatusContext';

const NO_STATUS = { statuses: {}, mode: 'view' as const };

interface Props {
  version: MapVersion;
  dark: boolean;
  canRestore: boolean;
  onRestore: () => void;
  onClose: () => void;
}

/** Read-only canvas showing an old version over the editor (the editor keeps its state underneath). */
export function VersionPreview(props: Props) {
  return (
    <ReactFlowProvider>
      <Preview {...props} />
    </ReactFlowProvider>
  );
}

function Preview({ version, dark, canRestore, onRestore, onClose }: Props) {
  const [nodes, setNodes, onNodesChange] = useNodesState<TopoFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<TopoFlowEdge>([]);
  useEffect(() => {
    setNodes(toFlowNodes(version.snapshot.nodes));
    setEdges(toFlowEdges(version.snapshot.edges));
  }, [version, setNodes, setEdges]);

  return (
    <div className="version-preview" data-testid="version-preview-canvas">
      <div className="banner info preview-banner">
        <span>
          Previewing <strong>version {version.version}</strong> “{version.snapshot.name}” · saved{' '}
          {relativeTime(version.createdAt)} by {version.author ?? 'unknown user'}. Live status is not shown.
        </span>
        <span className="banner-actions">
          {canRestore && (
            <button type="button" className="primary" onClick={onRestore} data-testid="preview-restore">
              Restore this version
            </button>
          )}
          <button type="button" onClick={onClose} data-testid="preview-close">
            Back to editing
          </button>
        </span>
      </div>
      <div className="version-preview-canvas">
        <StatusContext.Provider value={NO_STATUS}>
          <ReactFlow<TopoFlowNode, TopoFlowEdge>
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            connectionMode={ConnectionMode.Loose}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            colorMode={dark ? 'dark' : 'light'}
            fitView
            fitViewOptions={{ padding: 0.15, maxZoom: 1.2 }}
            minZoom={0.1}
          >
            <Background variant={BackgroundVariant.Lines} gap={40} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </StatusContext.Provider>
      </div>
    </div>
  );
}
