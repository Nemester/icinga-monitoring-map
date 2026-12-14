import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { TopoMap } from '@icinga-monitoring-map/shared';
import { sampleMap, testApp } from './helpers.js';

// A computed URL keeps TypeScript from type-checking the plain JS script.
const SCRIPT = new URL('../../../scripts/import-maps.mjs', import.meta.url).href;
type ImportMaps = (opts: {
  baseUrl: string;
  docs: object[];
  auth?: { user: string; password: string } | null;
}) => Promise<{ name: string; oldId?: string; id: string; links: number }[]>;

let server: Server | null = null;
afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

async function start(env: Record<string, string> = {}) {
  const { app, services } = await testApp(env);
  server = app.listen(0);
  await new Promise((r) => server!.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const { importMaps } = (await import(SCRIPT)) as { importMaps: ImportMaps };
  return { baseUrl: `http://127.0.0.1:${port}`, services, importMaps };
}

/** Two maps that link to each other by their file ids, plus a link to a map outside the import. */
function linkedDocs() {
  const overviewId = randomUUID();
  const detailId = randomUUID();
  const outside = randomUUID();
  const overview = sampleMap({ name: 'Overview' });
  overview.nodes[0] = { ...overview.nodes[0]!, linkMapId: detailId };
  overview.nodes[1] = { ...overview.nodes[1]!, linkMapId: outside };
  const detail = sampleMap({ name: 'Detail' });
  detail.nodes[2] = { ...detail.nodes[2]!, linkMapId: overviewId };
  return { overview: { ...overview, id: overviewId }, detail: { ...detail, id: detailId }, outside };
}

describe('scripts/import-maps.mjs', () => {
  it('imports maps and points links between them at the new ids', async () => {
    const { baseUrl, services, importMaps } = await start();
    const { overview, detail, outside } = linkedDocs();

    const result = await importMaps({ baseUrl, docs: [overview, detail] });

    expect(result.map((r) => [r.name, r.links])).toEqual([
      ['Overview', 1],
      ['Detail', 1],
    ]);
    const [newOverview, newDetail] = (await Promise.all(result.map((r) => services.maps.get(r.id)))) as TopoMap[];
    expect(newOverview!.id).not.toBe(overview.id);
    expect(newOverview!.nodes[0]!.linkMapId).toBe(newDetail!.id);
    // A link to a map that was not imported stays untouched.
    expect(newOverview!.nodes[1]!.linkMapId).toBe(outside);
    expect(newDetail!.nodes[2]!.linkMapId).toBe(newOverview!.id);
  });

  it('sends basic-auth credentials and reports API errors', async () => {
    const { baseUrl, importMaps } = await start({
      AUTH_MODE: 'basic',
      EDITOR_USER: 'editor',
      EDITOR_PASSWORD: 'secret',
    });
    const { overview } = linkedDocs();

    await expect(importMaps({ baseUrl, docs: [overview] })).rejects.toThrow(/HTTP 401/);
    const result = await importMaps({ baseUrl, docs: [overview], auth: { user: 'editor', password: 'secret' } });
    expect(result).toHaveLength(1);
    await expect(
      importMaps({ baseUrl, docs: [{ ...overview, schemaVersion: 2 }], auth: { user: 'editor', password: 'secret' } }),
    ).rejects.toThrow(/HTTP 400 .*schemaVersion/);
  });
});
