import type { Request, Response } from 'express';
import {
  fileSlug,
  type MapCreateInput,
  type MapImportInput,
  type MapSummary,
  type TopoMap,
} from '@icinga-monitoring-map/shared';
import { currentUser } from '../middleware/auth.js';
import { input } from '../middleware/validate.js';
import type { MapService } from '../services/MapService.js';
import type { StatusService } from '../services/StatusService.js';

export class MapController {
  constructor(
    private readonly maps: MapService,
    private readonly status: StatusService,
  ) {}

  list = async (_req: Request, res: Response): Promise<void> => {
    const [summaries, bindings] = await Promise.all([this.maps.list(), this.maps.allBindings()]);
    const worst = await this.status.worstStates(bindings);
    const body: MapSummary[] = summaries.map((s) => ({ ...s, worstState: worst.get(s.id) ?? 'unbound' }));
    res.json(body);
  };

  /** Create an empty map, or import when the body is a full map (has `nodes`). */
  create = async (_req: Request, res: Response): Promise<void> => {
    const body = input<MapCreateInput | MapImportInput>(res, 'body');
    const author = currentUser(res);
    const map = 'nodes' in body ? await this.maps.importMap(body, { author }) : await this.maps.create(body, author);
    res.status(201).location(`/api/maps/${map.id}`).json(map);
  };

  get = async (_req: Request, res: Response): Promise<void> => {
    res.json(await this.maps.get(input<{ id: string }>(res, 'params').id));
  };

  update = async (_req: Request, res: Response): Promise<void> => {
    const { id } = input<{ id: string }>(res, 'params');
    const map = await this.maps.update(id, input<TopoMap>(res, 'body'), currentUser(res));
    await this.status.mapChanged(id);
    res.json(map);
  };

  remove = async (_req: Request, res: Response): Promise<void> => {
    const { id } = input<{ id: string }>(res, 'params');
    await this.maps.delete(id);
    await this.status.mapChanged(id, true);
    res.status(204).end();
  };

  duplicate = async (_req: Request, res: Response): Promise<void> => {
    const map = await this.maps.duplicate(input<{ id: string }>(res, 'params').id, currentUser(res));
    res.status(201).location(`/api/maps/${map.id}`).json(map);
  };

  exportMap = async (_req: Request, res: Response): Promise<void> => {
    const map = await this.maps.get(input<{ id: string }>(res, 'params').id);
    res.setHeader('Content-Disposition', `attachment; filename="${fileSlug(map.name)}.json"`);
    res.type('application/json').send(JSON.stringify(map, null, 2));
  };

  versions = async (_req: Request, res: Response): Promise<void> => {
    res.json(await this.maps.listVersions(input<{ id: string }>(res, 'params').id));
  };

  version = async (_req: Request, res: Response): Promise<void> => {
    const { id, version } = input<{ id: string; version: number }>(res, 'params');
    res.json(await this.maps.getVersion(id, version));
  };

  restoreVersion = async (_req: Request, res: Response): Promise<void> => {
    const { id, version } = input<{ id: string; version: number }>(res, 'params');
    const { updatedAt } = input<{ updatedAt: string }>(res, 'body');
    const map = await this.maps.restoreVersion(id, version, updatedAt, currentUser(res));
    await this.status.mapChanged(id);
    res.json(map);
  };
}
