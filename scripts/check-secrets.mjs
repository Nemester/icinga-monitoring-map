#!/usr/bin/env node
/**
 * Acceptance check: Icinga credentials must not end up in the built frontend.
 * Scans apps/web/dist for credential env names and, if set in the environment,
 * for the actual secret values. Exit code 1 on any hit.
 */
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('apps/web/dist');
if (!fs.existsSync(dist)) {
  console.error('apps/web/dist not found - run `npm run build` first');
  process.exit(2);
}
const needles = ['ICINGA_PASSWORD', 'ICINGA_USER', 'EDITOR_PASSWORD', 'VIEWER_PASSWORD'];
for (const k of needles) {
  const v = process.env[k];
  if (v && v.length >= 4) needles.push(v);
}
const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dist);
let hits = 0;
for (const f of files) {
  const text = fs.readFileSync(f, 'latin1');
  for (const n of needles) {
    if (text.includes(n)) {
      console.error(
        `FOUND ${n.startsWith('ICINGA') || n.endsWith('PASSWORD') ? n : '<secret value>'} in ${path.relative(process.cwd(), f)}`,
      );
      hits++;
    }
  }
}
if (hits) process.exit(1);
console.log(`check-secrets: ${files.length} files in apps/web/dist are clean`);
