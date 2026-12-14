#!/usr/bin/env node
/**
 * Regenerates the screenshots in docs/images from the built app in mock mode.
 * Usage: npm run build && npm run docs:screenshots
 * Uses a throwaway database, so it never touches your maps.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 3996;
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve('docs/images');
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'icinga-monitoring-map-shots-'));

if (!fs.existsSync('apps/server/dist/index.js') || !fs.existsSync('apps/web/dist/index.html')) {
  console.error('Build first: npm run build');
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

const server = spawn('node', ['apps/server/dist/index.js'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DATABASE_PATH: path.join(dbDir, 'shots.sqlite'),
    ICINGA_URL: '',
    AUTH_MODE: 'none',
    MOCK_FLIP_INTERVAL_SEC: '3600',
    POLL_INTERVAL_SEC: '2',
    ICINGA_WEB_URL: 'https://icinga.example.com/icingaweb2',
    LOG_LEVEL: 'warn',
  },
  stdio: 'inherit',
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

const api = (p, init) => fetch(`${BASE}${p}`, init).then((r) => r.json());
const force = (key, state, output) =>
  fetch(`${BASE}/api/mock/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, state, output }),
  });

/** Lets the canvas settle (fit-view, measured edges) before a shot. */
const settle = (page, ms = 900) => page.waitForTimeout(ms);

async function shoot(page, name, opts = {}) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });
  console.log(`docs/images/${name}.png`);
}

try {
  await waitForServer();
  const maps = await api('/api/maps');
  const webapp = maps.find((m) => m.name === 'Demo web application').id;
  const detail = maps.find((m) => m.name === 'Demo data tier').id;
  // One fresh, unhandled problem so the list and the impact halo have something to show.
  await force('backend02!db-connection', 'critical', "CRITICAL - Can't connect to MySQL server on db01:3306 (110)");

  const browser = await chromium.launch();
  const light = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' });
  const page = await light.newPage();

  // Map list
  await page.goto(`${BASE}/`);
  await page.getByTestId('map-row').first().waitFor();
  await settle(page, 600);
  await shoot(page, 'map-list', { clip: { x: 0, y: 0, width: 1440, height: 420 } });

  // Live view with problem list and impact
  await page.goto(`${BASE}/maps/${webapp}`);
  await page.getByTestId('problem-row').first().waitFor();
  await settle(page);
  await shoot(page, 'live-view');

  // Tooltip of an impacted node
  await page.getByTestId('topo-node').filter({ hasText: 'proxy01' }).hover();
  await settle(page, 300);
  await shoot(page, 'impact-tooltip', { clip: { x: 300, y: 150, width: 820, height: 520 } });

  // Drill-down target
  await page.goto(`${BASE}/maps/${detail}`);
  await page.getByTestId('topo-node').first().waitFor();
  await settle(page);
  await shoot(page, 'drill-down');

  // Editor with a selected node and the binding picker
  await page.goto(`${BASE}/maps/${webapp}/edit`);
  await page.getByTestId('topo-node').first().waitFor();
  await settle(page);
  await page.getByTestId('topo-node').filter({ hasText: 'backend02' }).click();
  await settle(page, 400);
  await shoot(page, 'editor');

  // Version history
  await page.getByTestId('history-toggle').click();
  await page.getByTestId('version').first().waitFor();
  await settle(page, 400);
  await shoot(page, 'history');

  // Dark theme, kiosk mode
  const dark = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'dark' });
  const darkPage = await dark.newPage();
  await darkPage.goto(`${BASE}/maps/${webapp}?kiosk=1&problems=1`);
  await darkPage.getByTestId('problem-row').first().waitFor();
  await settle(darkPage, 1200);
  await shoot(darkPage, 'kiosk-dark');

  // Phone
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const phonePage = await phone.newPage();
  await phonePage.goto(`${BASE}/maps/${webapp}`);
  await phonePage.getByTestId('problem-row').first().waitFor();
  await settle(phonePage, 1200);
  await shoot(phonePage, 'mobile');

  await browser.close();
} finally {
  server.kill();
  fs.rmSync(dbDir, { recursive: true, force: true });
}
