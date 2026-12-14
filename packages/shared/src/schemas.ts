import { z } from 'zod';
import { MAX_EDGES, MAX_NODES, NODE_ICONS, NODE_KINDS, NORMALISED_STATES } from './constants.js';

export { MAX_EDGES, MAX_NODES, NODE_ICONS, NODE_KINDS, NORMALISED_STATES };

/** Shared zod schemas. The TypeScript types in types.ts are inferred from these. */

const hostName = z.string().trim().min(1).max(255);
const serviceName = z.string().trim().min(1).max(255);

export const noneBindingSchema = z.object({ kind: z.literal('none') });
export const hostBindingSchema = z.object({
  kind: z.literal('host'),
  host: hostName,
  includeServices: z.boolean().optional(),
});
export const serviceBindingSchema = z.object({
  kind: z.literal('service'),
  host: hostName,
  service: serviceName,
});

export const icingaBindingSchema = z.discriminatedUnion('kind', [
  noneBindingSchema,
  hostBindingSchema,
  serviceBindingSchema,
]);
export const edgeBindingSchema = z.discriminatedUnion('kind', [noneBindingSchema, serviceBindingSchema]);

export const nodeIconSchema = z.enum(NODE_ICONS);

const finite = z.number().finite();
const elementId = z.uuid();

export const topoNodeSchema = z
  .object({
    id: elementId,
    kind: z.enum(NODE_KINDS),
    label: z.string().max(200),
    icon: nodeIconSchema.optional(),
    position: z.object({ x: finite, y: finite }),
    size: z.object({ width: finite.positive(), height: finite.positive() }).optional(),
    parentId: elementId.optional(),
    binding: icingaBindingSchema,
    /** Drill-down: clicking the node in the live view opens this map (D-37). */
    linkMapId: z.uuid().optional(),
  })
  .refine((n) => n.kind !== 'label' || n.binding.kind === 'none', {
    message: 'label nodes cannot have a binding',
    path: ['binding'],
  });

export const topoEdgeSchema = z.object({
  id: elementId,
  source: elementId,
  target: elementId,
  label: z.string().max(200).optional(),
  binding: edgeBindingSchema,
  style: z.enum(['solid', 'dashed']).optional(),
  arrow: z.enum(['none', 'forward', 'both']).optional(),
});

export const viewportSchema = z.object({ x: finite, y: finite, zoom: finite.positive() });

const mapName = z.string().trim().min(1).max(200);
const mapDescription = z.string().max(2000).optional();

/** Validates node/edge references inside one map. */
function checkReferences(
  m: {
    nodes: { id: string; parentId?: string; kind: string }[];
    edges: { id: string; source: string; target: string }[];
  },
  ctx: z.RefinementCtx,
): void {
  const ids = new Set<string>();
  for (const n of m.nodes) {
    if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: `duplicate node id ${n.id}`, path: ['nodes'] });
    ids.add(n.id);
  }
  const groups = new Set(m.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
  for (const n of m.nodes) {
    if (n.parentId && n.kind === 'group') {
      // Groups are never nested (D-8); this also rules out self-parenting and cycles.
      ctx.addIssue({ code: 'custom', message: `group ${n.id} cannot be inside another group`, path: ['nodes'] });
    } else if (n.parentId && !groups.has(n.parentId)) {
      ctx.addIssue({ code: 'custom', message: `node ${n.id} has unknown parent group`, path: ['nodes'] });
    }
  }
  const edgeIds = new Set<string>();
  for (const e of m.edges) {
    if (edgeIds.has(e.id) || ids.has(e.id))
      ctx.addIssue({ code: 'custom', message: `duplicate edge id ${e.id}`, path: ['edges'] });
    edgeIds.add(e.id);
    if (!ids.has(e.source) || !ids.has(e.target))
      ctx.addIssue({ code: 'custom', message: `edge ${e.id} references a missing node`, path: ['edges'] });
  }
}

/** Fields of a map document; id and timestamps are added per use below. */
const mapDocumentShape = {
  schemaVersion: z.literal(1, { error: 'unsupported schemaVersion (this app understands version 1)' }),
  name: mapName,
  description: mapDescription,
  nodes: z.array(topoNodeSchema).max(MAX_NODES),
  edges: z.array(topoEdgeSchema).max(MAX_EDGES),
  viewport: viewportSchema.optional(),
};

/** The full map document as exchanged by the API. */
export const topoMapSchema = z
  .object({ id: z.uuid(), ...mapDocumentShape, createdAt: z.string(), updatedAt: z.string() })
  .superRefine(checkReferences);

/** PUT /api/maps/:id body: the full map, with updatedAt as loaded. */
export const mapUpdateSchema = topoMapSchema;

/** POST /api/maps body without nodes: create an empty map. */
export const mapCreateSchema = z.object({
  name: mapName,
  description: mapDescription,
});

/**
 * POST /api/maps body with nodes: import. id/createdAt/updatedAt are optional
 * because they are replaced on import anyway.
 */
export const mapImportSchema = z
  .object({
    id: z.string().optional(),
    ...mapDocumentShape,
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .superRefine(checkReferences);

export const mapIdParamsSchema = z.object({ id: z.uuid({ error: 'map id must be a UUID' }) });

export const hostSearchQuerySchema = z.object({ q: z.string().max(255).optional().default('') });
export const serviceSearchQuerySchema = z.object({
  host: hostName,
  q: z.string().max(255).optional().default(''),
});

export const normalisedStateSchema = z.enum(NORMALISED_STATES);

/** States that can be forced in mock mode. */
export const mockStateBodySchema = z.object({
  key: z.string().min(1).max(512),
  state: z.enum(['ok', 'warning', 'critical', 'unknown', 'unreachable', 'pending']),
  output: z.string().max(1000).optional(),
});

/** Editor live-status query (see docs/decisions.md D-6). */
export const statusQueryBodySchema = z.object({
  bindings: z.array(icingaBindingSchema).max(MAX_NODES + MAX_EDGES),
});

export const mapVersionParamsSchema = mapIdParamsSchema.extend({
  version: z.coerce.number().int().positive(),
});

/** POST /api/maps/:id/versions/:version/restore: the map's updatedAt as loaded (409 on mismatch). */
export const mapRestoreBodySchema = z.object({ updatedAt: z.string().min(1) });
