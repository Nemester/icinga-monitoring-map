import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  hostSearchQuerySchema,
  mapCreateSchema,
  mapIdParamsSchema,
  mapImportSchema,
  mapRestoreBodySchema,
  mapVersionParamsSchema,
  mapUpdateSchema,
  mockStateBodySchema,
  serviceSearchQuerySchema,
  statusQueryBodySchema,
} from '@icinga-monitoring-map/shared';
import { requireEditor } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import type { HealthController } from '../controllers/HealthController.js';
import type { MapController } from '../controllers/MapController.js';
import type { IcingaController } from '../controllers/IcingaController.js';
import type { StatusController } from '../controllers/StatusController.js';
import type { MockController } from '../controllers/MockController.js';

export interface Controllers {
  health: HealthController;
  maps: MapController;
  icinga: IcingaController;
  status: StatusController;
  mock: MockController | null;
}

const byId = validate({ params: mapIdParamsSchema });
const validateCreate = validate({ body: mapCreateSchema });
const validateImport = validate({ body: mapImportSchema });
/** POST /api/maps creates an empty map, or imports one when the body has `nodes`. */
const createOrImport = (req: Request, res: Response, next: NextFunction) =>
  (req.body && typeof req.body === 'object' && 'nodes' in req.body ? validateImport : validateCreate)(req, res, next);

/** Routes needing authentication (mounted after the auth middleware). */
export function apiRoutes(c: Controllers): Router {
  const r = Router();
  r.get('/config', c.health.uiConfig);
  r.get('/metrics', c.health.metrics);

  r.get('/maps', c.maps.list);
  r.post('/maps', requireEditor, createOrImport, c.maps.create);
  r.get('/maps/:id', byId, c.maps.get);
  r.put('/maps/:id', requireEditor, validate({ params: mapIdParamsSchema, body: mapUpdateSchema }), c.maps.update);
  r.delete('/maps/:id', requireEditor, byId, c.maps.remove);
  r.post('/maps/:id/duplicate', requireEditor, byId, c.maps.duplicate);
  r.get('/maps/:id/export', byId, c.maps.exportMap);
  r.get('/maps/:id/versions', byId, c.maps.versions);
  r.get('/maps/:id/versions/:version', validate({ params: mapVersionParamsSchema }), c.maps.version);
  r.post(
    '/maps/:id/versions/:version/restore',
    requireEditor,
    validate({ params: mapVersionParamsSchema, body: mapRestoreBodySchema }),
    c.maps.restoreVersion,
  );

  r.get('/maps/:id/status', byId, c.status.snapshot);
  r.get('/maps/:id/status/stream', byId, c.status.stream);
  r.post('/status/query', requireEditor, validate({ body: statusQueryBodySchema }), c.status.query);

  r.get('/icinga/hosts', requireEditor, validate({ query: hostSearchQuerySchema }), c.icinga.hosts);
  r.get('/icinga/services', requireEditor, validate({ query: serviceSearchQuerySchema }), c.icinga.services);

  if (c.mock) r.post('/mock/state', requireEditor, validate({ body: mockStateBodySchema }), c.mock.setState);
  return r;
}

/** Public routes (no auth). */
export function publicRoutes(c: Controllers): Router {
  const r = Router();
  r.get('/health', c.health.health);
  return r;
}
