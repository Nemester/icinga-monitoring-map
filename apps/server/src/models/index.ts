import {
  DataTypes,
  Model,
  type CreationOptional,
  type ForeignKey,
  type InferAttributes,
  type InferCreationAttributes,
  type Sequelize,
} from 'sequelize';
import type { EdgeBinding, IcingaBinding, TopoMap } from '@icinga-monitoring-map/shared';

export class MapModel extends Model<InferAttributes<MapModel>, InferCreationAttributes<MapModel>> {
  declare id: string;
  declare name: string;
  declare description: string | null;
  declare viewport: { x: number; y: number; zoom: number } | null;
  declare schemaVersion: number;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

export class MapNodeModel extends Model<InferAttributes<MapNodeModel>, InferCreationAttributes<MapNodeModel>> {
  declare id: string;
  declare mapId: ForeignKey<MapModel['id']>;
  declare sortOrder: number;
  declare kind: string;
  declare label: string;
  declare icon: string | null;
  declare posX: number;
  declare posY: number;
  declare width: number | null;
  declare height: number | null;
  declare parentId: string | null;
  declare binding: IcingaBinding;
  declare linkMapId: string | null;
}

export class MapEdgeModel extends Model<InferAttributes<MapEdgeModel>, InferCreationAttributes<MapEdgeModel>> {
  declare id: string;
  declare mapId: ForeignKey<MapModel['id']>;
  declare sortOrder: number;
  declare sourceId: string;
  declare targetId: string;
  declare label: string | null;
  declare style: string | null;
  declare arrow: string | null;
  declare binding: EdgeBinding;
}

/** One saved state of a map (version history). */
export class MapVersionModel extends Model<InferAttributes<MapVersionModel>, InferCreationAttributes<MapVersionModel>> {
  declare id: string;
  declare mapId: ForeignKey<MapModel['id']>;
  declare version: number;
  declare action: string;
  declare author: string | null;
  declare summary: string[];
  declare nodeCount: number;
  declare edgeCount: number;
  declare snapshot: TopoMap;
  declare createdAt: CreationOptional<Date>;
}

export interface Models {
  Map: typeof MapModel;
  MapNode: typeof MapNodeModel;
  MapEdge: typeof MapEdgeModel;
  MapVersion: typeof MapVersionModel;
}

export function initModels(sequelize: Sequelize): Models {
  MapModel.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      name: { type: DataTypes.STRING, allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true },
      viewport: { type: DataTypes.JSON, allowNull: true },
      schemaVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
      createdAt: DataTypes.DATE,
      updatedAt: DataTypes.DATE,
    },
    { sequelize, modelName: 'Map', tableName: 'maps', timestamps: true },
  );

  MapNodeModel.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      kind: { type: DataTypes.STRING, allowNull: false },
      label: { type: DataTypes.STRING, allowNull: false, defaultValue: '' },
      icon: { type: DataTypes.STRING, allowNull: true },
      posX: { type: DataTypes.FLOAT, allowNull: false },
      posY: { type: DataTypes.FLOAT, allowNull: false },
      width: { type: DataTypes.FLOAT, allowNull: true },
      height: { type: DataTypes.FLOAT, allowNull: true },
      parentId: { type: DataTypes.UUID, allowNull: true },
      binding: { type: DataTypes.JSON, allowNull: false },
      linkMapId: { type: DataTypes.UUID, allowNull: true },
    },
    {
      sequelize,
      modelName: 'MapNode',
      tableName: 'map_nodes',
      timestamps: false,
      indexes: [{ fields: ['mapId'] }],
    },
  );

  MapEdgeModel.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      sourceId: { type: DataTypes.UUID, allowNull: false },
      targetId: { type: DataTypes.UUID, allowNull: false },
      label: { type: DataTypes.STRING, allowNull: true },
      style: { type: DataTypes.STRING, allowNull: true },
      arrow: { type: DataTypes.STRING, allowNull: true },
      binding: { type: DataTypes.JSON, allowNull: false },
    },
    {
      sequelize,
      modelName: 'MapEdge',
      tableName: 'map_edges',
      timestamps: false,
      indexes: [{ fields: ['mapId'] }],
    },
  );

  MapVersionModel.init(
    {
      id: { type: DataTypes.UUID, primaryKey: true },
      version: { type: DataTypes.INTEGER, allowNull: false },
      action: { type: DataTypes.STRING, allowNull: false },
      author: { type: DataTypes.STRING, allowNull: true },
      summary: { type: DataTypes.JSON, allowNull: false },
      nodeCount: { type: DataTypes.INTEGER, allowNull: false },
      edgeCount: { type: DataTypes.INTEGER, allowNull: false },
      snapshot: { type: DataTypes.JSON, allowNull: false },
      createdAt: DataTypes.DATE,
    },
    {
      sequelize,
      modelName: 'MapVersion',
      tableName: 'map_versions',
      timestamps: true,
      updatedAt: false,
      indexes: [{ unique: true, fields: ['mapId', 'version'] }],
    },
  );

  const fk = { name: 'mapId', allowNull: false };
  MapModel.hasMany(MapNodeModel, { foreignKey: fk, as: 'nodes', onDelete: 'CASCADE', hooks: true });
  MapModel.hasMany(MapEdgeModel, { foreignKey: fk, as: 'edges', onDelete: 'CASCADE', hooks: true });
  MapNodeModel.belongsTo(MapModel, { foreignKey: fk, onDelete: 'CASCADE' });
  MapEdgeModel.belongsTo(MapModel, { foreignKey: fk, onDelete: 'CASCADE' });
  // Versions are removed by the database cascade (no per-row hooks: snapshots can be large).
  MapModel.hasMany(MapVersionModel, { foreignKey: fk, as: 'versions', onDelete: 'CASCADE' });
  MapVersionModel.belongsTo(MapModel, { foreignKey: fk, onDelete: 'CASCADE' });

  return { Map: MapModel, MapNode: MapNodeModel, MapEdge: MapEdgeModel, MapVersion: MapVersionModel };
}
