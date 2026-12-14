import type { NodeIcon, NormalisedState } from '@icinga-monitoring-map/shared';

interface IconProps {
  size?: number;
  className?: string;
  title?: string;
}

function Svg({ size = 20, className, title, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

const NODE_ICON_PATHS: Record<NodeIcon, React.ReactNode> = {
  proxy: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 12h10M14 9l3 3-3 3M10 9l-3 3 3 3" />
    </>
  ),
  loadbalancer: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="19" r="2" />
      <circle cx="12" cy="19" r="2" />
      <circle cx="19" cy="19" r="2" />
      <path d="M12 7v10M12 11l-6 6M12 11l6 6" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="1.5" />
      <rect x="3" y="13" width="18" height="7" rx="1.5" />
      <path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" />
      <path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13" />
      <path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" />
    </>
  ),
  firewall: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <path d="M3 9.3h18M3 14.6h18M9 4v5.3M15 4v5.3M6 9.3v5.3M12 9.3v5.3M18 9.3v5.3M9 14.6V20M15 14.6V20" />
    </>
  ),
  cloud: <path d="M7 18h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.5 9.1 4.5 4.5 0 0 0 7 18z" />,
  generic: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M9 12h6" />
    </>
  ),
};

export function NodeIconSvg({ icon, ...p }: IconProps & { icon: NodeIcon }) {
  return <Svg {...p}>{NODE_ICON_PATHS[icon]}</Svg>;
}

const STATE_ICON_PATHS: Record<NormalisedState, React.ReactNode> = {
  ok: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  warning: <path d="M12 5.5v8M12 18.5h.01" />,
  critical: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  unknown: <path d="M9 9a3 3 0 1 1 4.2 2.75c-.75.35-1.2 1-1.2 1.8V14.5M12 18.5h.01" />,
  unreachable: (
    <path d="M9.5 14.5l-2 2a2.8 2.8 0 0 1-4-4l2-2M14.5 9.5l2-2a2.8 2.8 0 0 1 4 4l-2 2M8 3.5v2.5M3.5 8H6M16 20.5V18M20.5 16H18" />
  ),
  pending: <path d="M7 4h10M7 20h10M8 4c0 5 8 6 8 16M16 4c0 5-8 6-8 16" />,
  stale: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4.5l3 2" />
    </>
  ),
  notfound: <path d="M12 3.5l9 16H3zM12 10v4M12 17h.01" />,
  unbound: <circle cx="12" cy="12" r="3" />,
};

export function StateIcon({ state, ...p }: IconProps & { state: NormalisedState }) {
  return <Svg {...p}>{STATE_ICON_PATHS[state]}</Svg>;
}

export function AckIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 5h16v11H9l-5 4z" />
      <path d="M8.5 10.5l2.5 2.5 4.5-4.5" />
    </Svg>
  );
}

export function DowntimeIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
    </Svg>
  );
}

export function GroupIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="4 3" />
    </Svg>
  );
}

export function TextIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M5 6V4h14v2M12 4v16M9 20h6" />
    </Svg>
  );
}

/** Drill-down: the node opens another map. */
export function MapLinkIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14 4h6v6M20 4l-8 8" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </Svg>
  );
}
