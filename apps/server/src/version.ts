import fs from 'node:fs';

/** The server's package.json version (same path from src/ in dev and dist/ in production). */
export const APP_VERSION: string = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
