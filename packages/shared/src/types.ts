import type { z } from 'zod';
import type {
  icingaBindingSchema,
  edgeBindingSchema,
  nodeIconSchema,
  normalisedStateSchema,
  topoEdgeSchema,
  topoMapSchema,
  topoNodeSchema,
  mapCreateSchema,
  mapImportSchema,
  mockStateBodySchema,
} from './schemas.js';

export type IcingaBinding = z.infer<typeof icingaBindingSchema>;
export type EdgeBinding = z.infer<typeof edgeBindingSchema>;
export type NodeIcon = z.infer<typeof nodeIconSchema>;
export type TopoNode = z.infer<typeof topoNodeSchema>;
export type TopoEdge = z.infer<typeof topoEdgeSchema>;
export type TopoMap = z.infer<typeof topoMapSchema>;
export type MapCreateInput = z.infer<typeof mapCreateSchema>;
export type MapImportInput = z.infer<typeof mapImportSchema>;
export type NormalisedState = z.infer<typeof normalisedStateSchema>;
export type MockStateInput = z.infer<typeof mockStateBodySchema>;

export interface ObjectStatus {
  key: string; // "host", "host!service", or "host!*" (host + all its services, see D-5)
  state: NormalisedState;
  hard: boolean;
  handled: boolean;
  acknowledged: boolean;
  inDowntime: boolean;
  output?: string;
  lastCheck?: string;
  lastStateChange?: string;
}

export type StatusMap = Record<string, ObjectStatus>;

/** Row in GET /api/maps. */
export interface MapSummary {
  id: string;
  name: string;
  description?: string;
  nodeCount: number;
  createdAt: string;
  updatedAt: string;
  worstState: NormalisedState;
}

export interface ProviderHealth {
  ok: boolean;
  version?: string;
  error?: string;
}

export interface StatusMeta {
  lastSuccessAt: string | null;
  lastError: string | null;
  stale: boolean;
  provider: ProviderHealth;
  pollIntervalSec: number;
  /** True while Icinga's event stream is connected (near-real-time updates). */
  live: boolean;
}

export interface StatusSnapshot {
  statuses: StatusMap;
  meta: StatusMeta;
}

export type AuthMode = 'none' | 'basic';
export type IcingaMode = 'mock' | 'real';
export type Role = 'editor' | 'viewer';

export interface UiConfig {
  mode: IcingaMode;
  pollIntervalSec: number;
  staleAfterSec: number;
  icingaWebUrl: string | null;
  canEdit: boolean;
  authMode: AuthMode;
}

export interface HealthResponse {
  status: 'ok';
  mode: IcingaMode;
  icinga: ProviderHealth;
  version: string;
}

export interface NameEntry {
  name: string;
  displayName: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export type MapVersionAction = 'baseline' | 'create' | 'import' | 'duplicate' | 'save' | 'restore';

/** Row in GET /api/maps/:id/versions (version history). */
export interface MapVersionSummary {
  version: number;
  createdAt: string;
  author: string | null;
  action: MapVersionAction;
  /** Human-readable list of changes against the previous version. */
  summary: string[];
  nodeCount: number;
  edgeCount: number;
}

/** GET /api/maps/:id/versions/:version */
export interface MapVersion extends MapVersionSummary {
  snapshot: TopoMap;
}
