#!/usr/bin/env node
// Imports map JSON files into a running Icinga Monitoring Map and keeps the
// drill-down links between them.
//
// The server gives every imported map a new id. A node whose linkMapId is the
// `id` of another file in the same run is pointed at that map's new id
// afterwards; links to maps outside the run are left as they are.
//
//   node scripts/import-maps.mjs [--url http://localhost:3000] maps/*.json
//
// With AUTH_MODE=basic set MAP_USER and MAP_PASSWORD (an editor account).

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ baseUrl: string, docs: object[], auth?: { user: string, password: string } | null,
 *           fetch?: typeof fetch, log?: (line: string) => void }} opts
 * @returns {Promise<{ name: string, oldId?: string, id: string, links: number }[]>}
 */
export async function importMaps({ baseUrl, docs, auth = null, fetch = globalThis.fetch, log = () => {} }) {
  const base = baseUrl.replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json' };
  if (auth) headers.authorization = `Basic ${Buffer.from(`${auth.user}:${auth.password}`).toString('base64')}`;

  const call = async (method, path, body) => {
    let res;
    try {
      res = await fetch(`${base}/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      // Node's fetch only says "fetch failed"; the reason is in err.cause.
      const reason = err.cause?.code ?? err.cause?.message ?? err.message;
      const hint = reason === 'ECONNREFUSED' ? ' (is the app running there? Check --url)' : '';
      throw new Error(`cannot reach ${base}: ${reason}${hint}`);
    }
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try {
        message = JSON.parse(text).error?.message ?? text;
      } catch {
        // not JSON
      }
      throw new Error(`${method} ${path}: HTTP ${res.status} ${message}`);
    }
    return text ? JSON.parse(text) : null;
  };

  // 1. Import every map as it is.
  const imported = [];
  const newIds = new Map();
  for (const doc of docs) {
    const created = await call('POST', '/maps', doc);
    if (doc.id) newIds.set(doc.id, created.id);
    imported.push({ name: created.name, oldId: doc.id, id: created.id, links: 0 });
    log(`Imported "${created.name}" → ${base}/maps/${created.id}`);
  }

  // 2. Point links between the imported maps at the new ids.
  for (const entry of imported) {
    const map = await call('GET', `/maps/${entry.id}`);
    let changed = 0;
    const nodes = map.nodes.map((n) => {
      if (!n.linkMapId || !newIds.has(n.linkMapId)) return n;
      changed++;
      return { ...n, linkMapId: newIds.get(n.linkMapId) };
    });
    for (const n of map.nodes) {
      if (n.linkMapId && !newIds.has(n.linkMapId)) {
        log(`  "${entry.name}": "${n.label}" links to ${n.linkMapId}, which is not part of this import`);
      }
    }
    if (changed === 0) continue;
    await call('PUT', `/maps/${entry.id}`, { ...map, nodes });
    entry.links = changed;
    log(`  "${entry.name}": ${changed} drill-down link(s) updated`);
  }
  return imported;
}

function parseArgs(argv) {
  const files = [];
  let url = process.env.MAP_URL ?? 'http://localhost:3000';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url') url = argv[++i];
    else if (argv[i] === '-h' || argv[i] === '--help') return null;
    else files.push(argv[i]);
  }
  return files.length ? { url, files } : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error('Usage: node scripts/import-maps.mjs [--url http://localhost:3000] map.json...');
    console.error('Basic auth: set MAP_USER and MAP_PASSWORD.');
    process.exit(2);
  }
  const docs = args.files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const auth = process.env.MAP_USER ? { user: process.env.MAP_USER, password: process.env.MAP_PASSWORD ?? '' } : null;
  try {
    await importMaps({ baseUrl: args.url, docs, auth, log: (l) => console.log(l) });
  } catch (err) {
    console.error(`import-maps: ${err.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
