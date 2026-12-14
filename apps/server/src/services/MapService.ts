import { randomUUID } from 'node:crypto';
import { Op, UniqueConstraintError, type Sequelize, type Transaction } from 'sequelize';
import {
  createIdRemapper,
  groupsFirst,
  type IcingaBinding,
  type MapCreateInput,
  type MapImportInput,
  type MapSummary,
  type MapVersion,
  type MapVersionAction,
  type MapVersionSummary,
  type TopoEdge,
  type TopoMap,
  type TopoNode,
} from '@icinga-monitoring-map/shared';
import type { MapEdgeModel, MapModel, MapNodeModel, MapVersionModel, Models } from '../models/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors.js';
import { diffMaps } from './mapDiff.js';

const DEFAULT_VERSION_LIMIT = 200;
const CONFLICT_MESSAGE = 'The map was changed by someone else since you loaded it';

/** Who made a change; null when unknown (AUTH_MODE=none without AUTH_USER_HEADER). */
export type Author = string | null;

export interface MapServiceOptions {
  /** Versions kept per map; older ones are pruned. */
  versionLimit?: number;
}

/** A list row without the live worst state, which the StatusService adds. */
export type MapSummaryBase = Omit<MapSummary, 'worstState'>;

/** All business logic around maps. Returns plain shared-type objects, never model instances. */
export class MapService {
  private readonly versionLimit: number;

  constructor(
    private readonly sequelize: Sequelize,
    private readonly models: Models,
    opts: MapServiceOptions = {},
  ) {
    this.versionLimit = opts.versionLimit ?? DEFAULT_VERSION_LIMIT;
  }

  async list(): Promise<MapSummaryBase[]> {
    const [rows, counts] = await Promise.all([
      this.models.Map.findAll({ order: [['name', 'ASC']] }),
      this.models.MapNode.count({ group: ['mapId'] }) as unknown as Promise<{ mapId: string; count: number }[]>,
    ]);
    const countBy = new Map(counts.map((c) => [c.mapId, Number(c.count)]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ...(r.description ? { description: r.description } : {}),
      nodeCount: countBy.get(r.id) ?? 0,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async count(): Promise<number> {
    return this.models.Map.count();
  }

  async get(id: string, transaction?: Transaction): Promise<TopoMap> {
    const { MapNode, MapEdge } = this.models;
    const row = await this.requireMap(id, { transaction });
    const [nodes, edges] = await Promise.all([
      MapNode.findAll({ where: { mapId: id }, order: [['sortOrder', 'ASC']], transaction }),
      MapEdge.findAll({ where: { mapId: id }, order: [['sortOrder', 'ASC']], transaction }),
    ]);
    return mapToDto(row, nodes, edges);
  }

  /** Bindings of one map (for status polling). */
  async getBindings(id: string): Promise<IcingaBinding[]> {
    const { MapNode, MapEdge } = this.models;
    await this.requireMap(id, { idOnly: true });
    const [nodes, edges] = await Promise.all([
      MapNode.findAll({ where: { mapId: id }, attributes: ['binding'] }),
      MapEdge.findAll({ where: { mapId: id }, attributes: ['binding'] }),
    ]);
    return [...nodes.map((n) => n.binding), ...edges.map((e) => e.binding)];
  }

  /** Bindings of all maps, keyed by map id (for the list's worst-state badge). */
  async allBindings(): Promise<Map<string, IcingaBinding[]>> {
    const { MapNode, MapEdge } = this.models;
    const [maps, nodes, edges] = await Promise.all([
      this.models.Map.findAll({ attributes: ['id'] }),
      MapNode.findAll({ attributes: ['mapId', 'binding'] }),
      MapEdge.findAll({ attributes: ['mapId', 'binding'] }),
    ]);
    const out = new Map<string, IcingaBinding[]>(maps.map((m) => [m.id, []]));
    const rows = [...nodes, ...edges] as (MapNodeModel | MapEdgeModel)[];
    for (const r of rows) out.get(r.mapId as string)?.push(r.binding);
    return out;
  }

  async create(input: MapCreateInput, author: Author = null): Promise<TopoMap> {
    const id = randomUUID();
    await this.sequelize.transaction(async (t) => {
      await this.models.Map.create(
        { id, name: input.name, description: input.description ?? null, viewport: null, schemaVersion: 1 },
        { transaction: t },
      );
      await this.recordVersion(id, 'create', author, ['Created the map'], t);
    });
    return this.get(id);
  }

  /** Imports a full map document as a new map. All ids are regenerated (D-2). */
  async importMap(
    input: MapImportInput,
    opts: { nameSuffix?: string; author?: Author; action?: 'import' | 'duplicate'; note?: string } = {},
  ): Promise<TopoMap> {
    const nameSuffix = opts.nameSuffix ?? '';
    const newId = createIdRemapper(randomUUID);
    const nodes: TopoNode[] = input.nodes.map((n) => ({
      ...n,
      id: newId(n.id),
      ...(n.parentId ? { parentId: newId(n.parentId) } : {}),
    }));
    const edges: TopoEdge[] = input.edges.map((e) => ({
      ...e,
      id: newId(e.id),
      source: newId(e.source),
      target: newId(e.target),
    }));
    const id = randomUUID();
    await this.sequelize.transaction(async (t) => {
      await this.models.Map.create(
        {
          id,
          name: input.name + nameSuffix,
          description: input.description ?? null,
          viewport: input.viewport ?? null,
          schemaVersion: 1,
        },
        { transaction: t },
      );
      await this.writeChildren(id, nodes, edges, t);
      await this.recordVersion(id, opts.action ?? 'import', opts.author ?? null, [opts.note ?? 'Imported the map'], t);
    });
    return this.get(id);
  }

  /**
   * Replaces a map in one transaction. `map.updatedAt` must equal the
   * stored value, otherwise a ConflictError is thrown and nothing is written.
   * Each save with content changes becomes a new version.
   */
  async update(id: string, map: TopoMap, author: Author = null): Promise<TopoMap> {
    if (map.id !== id) throw new ValidationError('Map id in body does not match URL');
    return this.replace(id, map, author, 'save');
  }

  /** Lists the versions of a map, newest first. */
  async listVersions(id: string): Promise<MapVersionSummary[]> {
    await this.requireMap(id, { idOnly: true });
    const rows = await this.models.MapVersion.findAll({
      where: { mapId: id },
      attributes: { exclude: ['snapshot'] },
      order: [['version', 'DESC']],
    });
    return rows.map(versionSummaryToDto);
  }

  async getVersion(id: string, version: number): Promise<MapVersion> {
    const row = await this.models.MapVersion.findOne({ where: { mapId: id, version } });
    if (!row) throw new NotFoundError(`Version ${version} of map ${id} not found`);
    return { ...versionSummaryToDto(row), snapshot: row.snapshot };
  }

  /**
   * Makes an old version current again. This is a normal save (with the
   * optimistic-concurrency check) and is itself recorded as a new version,
   * so a restore can be undone too.
   */
  async restoreVersion(
    id: string,
    version: number,
    expectedUpdatedAt: string,
    author: Author = null,
  ): Promise<TopoMap> {
    const old = await this.getVersion(id, version);
    const doc: TopoMap = { ...old.snapshot, id, updatedAt: expectedUpdatedAt };
    return this.replace(id, doc, author, 'restore', `Restored version ${version}`);
  }

  private async replace(
    id: string,
    map: TopoMap,
    author: Author,
    action: 'save' | 'restore',
    note?: string,
  ): Promise<TopoMap> {
    const { MapNode, MapEdge, MapVersion } = this.models;
    try {
      await this.sequelize.transaction(async (t) => {
        const row = await this.requireMap(id, { transaction: t });
        if (row.updatedAt.toISOString() !== map.updatedAt) {
          throw new ConflictError(CONFLICT_MESSAGE, { currentUpdatedAt: row.updatedAt.toISOString() });
        }
        const before = await this.get(id, t);
        // Maps created before version history existed get their current state as a baseline first.
        if ((await MapVersion.count({ where: { mapId: id }, transaction: t })) === 0) {
          await this.recordVersion(id, 'baseline', null, ['State before version history was enabled'], t, before);
        }
        // Guarantee a strictly newer timestamp even within the same millisecond.
        const next = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
        const [affected] = await this.models.Map.update(
          {
            name: map.name,
            description: map.description ?? null,
            viewport: map.viewport ?? null,
            updatedAt: next,
          },
          { where: { id, updatedAt: row.updatedAt }, transaction: t, silent: true },
        );
        if (affected !== 1) throw new ConflictError(CONFLICT_MESSAGE);
        await MapNode.destroy({ where: { mapId: id }, transaction: t });
        await MapEdge.destroy({ where: { mapId: id }, transaction: t });
        await this.writeChildren(id, map.nodes, map.edges, t);

        const after = await this.get(id, t);
        const changes = diffMaps(before, after);
        // A save that changes nothing but the viewport does not create a version.
        if (action === 'save' && changes.length === 0) return;
        await this.recordVersion(id, action, author, note ? [note, ...changes] : changes, t, after);
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError) {
        throw new ValidationError('A node or edge id is already used by another map');
      }
      throw err;
    }
    return this.get(id);
  }

  /** Appends a version (snapshot of the current state) and prunes old ones beyond the limit. */
  private async recordVersion(
    mapId: string,
    action: MapVersionAction,
    author: Author,
    summary: string[],
    t: Transaction,
    snapshot?: TopoMap,
  ): Promise<void> {
    const { MapVersion } = this.models;
    const doc = snapshot ?? (await this.get(mapId, t));
    const last = (await MapVersion.max('version', { where: { mapId }, transaction: t })) as number | null;
    const version = (last ?? 0) + 1;
    await MapVersion.create(
      {
        id: randomUUID(),
        mapId,
        version,
        action,
        author,
        summary,
        nodeCount: doc.nodes.length,
        edgeCount: doc.edges.length,
        snapshot: doc,
      },
      { transaction: t },
    );
    const cutoff = version - this.versionLimit;
    if (cutoff > 0) await MapVersion.destroy({ where: { mapId, version: { [Op.lte]: cutoff } }, transaction: t });
  }

  async delete(id: string): Promise<void> {
    const n = await this.models.Map.destroy({ where: { id } });
    if (n === 0) throw new NotFoundError(`Map ${id} not found`);
  }

  async duplicate(id: string, author: Author = null): Promise<TopoMap> {
    const src = await this.get(id);
    return this.importMap(src, {
      nameSuffix: ' (copy)',
      author,
      action: 'duplicate',
      note: `Duplicated from "${src.name}"`,
    });
  }

  /** The map's row (only its id with `idOnly`); NotFoundError when it does not exist. */
  private async requireMap(
    id: string,
    { transaction, idOnly = false }: { transaction?: Transaction; idOnly?: boolean } = {},
  ): Promise<MapModel> {
    const row = await this.models.Map.findByPk(id, { transaction, ...(idOnly ? { attributes: ['id'] } : {}) });
    if (!row) throw new NotFoundError(`Map ${id} not found`);
    return row;
  }

  private async writeChildren(mapId: string, nodes: TopoNode[], edges: TopoEdge[], t: Transaction): Promise<void> {
    // Groups first, so parents always precede children (React Flow requirement).
    await this.models.MapNode.bulkCreate(
      groupsFirst(nodes).map((n, i) => ({
        id: n.id,
        mapId,
        sortOrder: i,
        kind: n.kind,
        label: n.label,
        icon: n.icon ?? null,
        posX: n.position.x,
        posY: n.position.y,
        width: n.size?.width ?? null,
        height: n.size?.height ?? null,
        parentId: n.parentId ?? null,
        binding: n.kind === 'label' ? { kind: 'none' } : n.binding,
        linkMapId: n.linkMapId ?? null,
      })),
      { transaction: t },
    );
    await this.models.MapEdge.bulkCreate(
      edges.map((e, i) => ({
        id: e.id,
        mapId,
        sortOrder: i,
        sourceId: e.source,
        targetId: e.target,
        label: e.label ?? null,
        style: e.style ?? null,
        arrow: e.arrow ?? null,
        binding: e.binding,
      })),
      { transaction: t },
    );
  }
}

function mapToDto(row: MapModel, nodes: MapNodeModel[], edges: MapEdgeModel[]): TopoMap {
  return {
    id: row.id,
    schemaVersion: 1,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    nodes: nodes.map(nodeToDto),
    edges: edges.map(edgeToDto),
    ...(row.viewport ? { viewport: row.viewport } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function versionSummaryToDto(v: MapVersionModel): MapVersionSummary {
  return {
    version: v.version,
    createdAt: v.createdAt.toISOString(),
    author: v.author,
    action: v.action as MapVersionAction,
    summary: v.summary,
    nodeCount: v.nodeCount,
    edgeCount: v.edgeCount,
  };
}

function nodeToDto(n: MapNodeModel): TopoNode {
  return {
    id: n.id,
    kind: n.kind as TopoNode['kind'],
    label: n.label,
    ...(n.icon ? { icon: n.icon as TopoNode['icon'] } : {}),
    position: { x: n.posX, y: n.posY },
    ...(n.width != null && n.height != null ? { size: { width: n.width, height: n.height } } : {}),
    ...(n.parentId ? { parentId: n.parentId } : {}),
    binding: n.binding,
    ...(n.linkMapId ? { linkMapId: n.linkMapId } : {}),
  };
}

function edgeToDto(e: MapEdgeModel): TopoEdge {
  return {
    id: e.id,
    source: e.sourceId,
    target: e.targetId,
    ...(e.label ? { label: e.label } : {}),
    binding: e.binding,
    ...(e.style ? { style: e.style as TopoEdge['style'] } : {}),
    ...(e.arrow ? { arrow: e.arrow as TopoEdge['arrow'] } : {}),
  };
}
