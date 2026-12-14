import { NODE_ICONS, type NodeIcon, type TopoNode } from '@icinga-monitoring-map/shared';
import { GroupIcon, NodeIconSvg, TextIcon } from './icons';

export interface PaletteItem {
  kind: TopoNode['kind'];
  icon?: NodeIcon;
  label: string;
}

export const DND_MIME = 'application/x-icinga-monitoring-map-node';

const ICON_LABELS: Record<NodeIcon, string> = {
  proxy: 'Proxy',
  loadbalancer: 'Load balancer',
  server: 'App server',
  database: 'Database',
  firewall: 'Firewall',
  cloud: 'Cloud',
  generic: 'Generic',
};

export const PALETTE: PaletteItem[] = [
  ...NODE_ICONS.map((icon) => ({ kind: 'object' as const, icon, label: ICON_LABELS[icon] })),
  { kind: 'group', label: 'Group' },
  { kind: 'label', label: 'Text label' },
];

/** Drag onto the canvas, or click to add at the centre. */
export function Palette({ onAdd }: { onAdd: (item: PaletteItem) => void }) {
  return (
    <div className="palette" aria-label="Node palette">
      <div className="panel-title">Add</div>
      {PALETTE.map((item) => (
        <button
          key={`${item.kind}-${item.icon ?? ''}`}
          type="button"
          className="palette-item"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DND_MIME, JSON.stringify(item));
            e.dataTransfer.effectAllowed = 'move';
          }}
          onClick={() => onAdd(item)}
          title={`Add ${item.label} (click, or drag onto the canvas)`}
          data-testid={`palette-${item.icon ?? item.kind}`}
        >
          {item.kind === 'object' ? (
            <NodeIconSvg icon={item.icon!} size={20} />
          ) : item.kind === 'group' ? (
            <GroupIcon size={20} />
          ) : (
            <TextIcon size={20} />
          )}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
