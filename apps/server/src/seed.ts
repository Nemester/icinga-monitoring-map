import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mapImportSchema, type MapImportInput } from '@icinga-monitoring-map/shared';
import type { MapService } from './services/MapService.js';

export const DEMO_MAP_PATH = fileURLToPath(new URL('../demo/demo-webapp.json', import.meta.url));
export const DEMO_DETAIL_PATH = fileURLToPath(new URL('../demo/demo-datatier.json', import.meta.url));

/** Labels of the demo nodes that link the two demo maps (D-37). */
const WEBAPP_LINK_LABEL = 'Data tier';
const DETAIL_BACK_LABEL = '← Web application';

function read(file: string): MapImportInput {
  return mapImportSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
}

/**
 * Imports the demo maps on first start, when the database has no maps: the
 * web application and its "Data tier" drill-down map, linked both ways.
 */
export async function seedDemoMap(
  maps: MapService,
  file = DEMO_MAP_PATH,
  detailFile = DEMO_DETAIL_PATH,
): Promise<boolean> {
  if ((await maps.count()) > 0) return false;
  const note = 'Demo map imported on first start';
  const webapp = await maps.importMap(read(file), { note });
  if (!fs.existsSync(detailFile)) return true;

  // Import regenerates ids: link the detail map back to the imported web application ...
  const detailDoc = read(detailFile);
  const detail = await maps.importMap(
    {
      ...detailDoc,
      nodes: detailDoc.nodes.map((n) => (n.label === DETAIL_BACK_LABEL ? { ...n, linkMapId: webapp.id } : n)),
    },
    { note },
  );
  // ... then the web application's group to the detail map.
  await maps.update(webapp.id, {
    ...webapp,
    nodes: webapp.nodes.map((n) =>
      n.kind === 'group' && n.label === WEBAPP_LINK_LABEL ? { ...n, linkMapId: detail.id } : n,
    ),
  });
  return true;
}
