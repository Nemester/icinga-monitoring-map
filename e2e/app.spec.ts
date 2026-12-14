import { expect, test, type Page } from '@playwright/test';

async function demoMapId(page: Page): Promise<string> {
  const maps = (await (await page.request.get('/api/maps')).json()) as { id: string; name: string }[];
  return maps.find((m) => m.name === 'Demo web application')!.id;
}

async function createMap(page: Page, name: string): Promise<string> {
  await page.goto('/');
  await page.getByTestId('new-map').click();
  await page.getByTestId('dialog-name').fill(name);
  await page.getByTestId('dialog-submit').click();
  await page.waitForURL(/\/maps\/[0-9a-f-]+\/edit$/);
  return page.url().split('/maps/')[1]!.split('/')[0]!;
}

/** Drags from a node's right handle onto another node. */
async function connect(page: Page, from: string, to: string) {
  const src = page.locator('.react-flow__node').filter({ hasText: from });
  const dst = page.locator('.react-flow__node').filter({ hasText: to });
  await src.hover();
  const handle = src.locator('.react-flow__handle-bottom');
  const hb = (await handle.boundingBox())!;
  const db = (await dst.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2, { steps: 12 });
  await page.mouse.up();
}

async function bindHost(page: Page, nodeLabel: string, hostName: string) {
  await page.locator('.react-flow__node').filter({ hasText: nodeLabel }).click();
  await page.getByTestId('binding-kind-host').check({ force: true });
  await page.getByTestId('binding-host').fill(hostName.slice(0, 5));
  await page.getByRole('option', { name: hostName }).click();
}

test('demo map shows live states; forcing a connection check to critical turns its edge red (acceptance)', async ({
  page,
}) => {
  const id = await demoMapId(page);
  await page.goto(`/maps/${id}`);
  await expect(page.getByTestId('view-title')).toHaveText('Demo web application');
  await expect(page.getByTestId('topo-node').first()).toBeVisible();
  const edge = page.getByTestId('topo-edge-label').filter({ hasText: 'MySQL' }).first();
  await expect(edge).toHaveAttribute('data-state', 'ok');

  await page.request.post('/api/mock/state', {
    data: { key: 'backend01!db-connection', state: 'critical', output: 'Connection refused' },
  });
  // Within POLL_INTERVAL_SEC + 2 s (pushed immediately by the mock route).
  await expect(edge).toHaveAttribute('data-state', 'critical', { timeout: 4_000 });
  await expect(page.getByTestId('state-counts')).toContainText('Critical');

  // tooltip
  await edge.hover();
  await expect(page.getByTestId('status-tooltip')).toContainText('Connection refused');

  // Handled problems are muted and show their icon.
  const backend01 = page.getByTestId('topo-node').filter({ hasText: 'backend01' });
  await expect(backend01).toHaveClass(/st-critical/);

  await page.request.post('/api/mock/state', { data: { key: 'backend01!db-connection', state: 'ok' } });
  await expect(edge).toHaveAttribute('data-state', 'ok', { timeout: 4_000 });
});

test('create proxy → backend → db, bind, save, reload: same map (acceptance)', async ({ page }) => {
  await createMap(page, 'E2E three tier');
  await page.getByTestId('palette-proxy').click();
  await page.getByTestId('prop-label').fill('proxy');
  // Move the new node away so the next ones don't overlap.
  const drag = async (label: string, dx: number, dy: number) => {
    const b = (await page.locator('.react-flow__node').filter({ hasText: label }).boundingBox())!;
    await page.mouse.move(b.x + 30, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 30 + dx, b.y + b.height / 2 + dy, { steps: 8 });
    await page.mouse.up();
  };
  await drag('proxy', 0, -200);
  await page.getByTestId('palette-database').click();
  await page.getByTestId('prop-label').fill('db');
  await drag('db', 0, 200);
  await page.getByTestId('palette-server').click();
  await page.getByTestId('prop-label').fill('backend');

  await connect(page, 'proxy', 'backend');
  await connect(page, 'backend', 'db');
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);

  await bindHost(page, 'proxy', 'proxy01');
  await expect(page.getByTestId('binding-preview')).toHaveAttribute('data-state', /ok|warning|critical|unknown/);
  await bindHost(page, 'backend', 'backend01');

  // Bind the backend → db edge to a connection check.
  await page.locator('.react-flow__edge').nth(1).click({ force: true });
  await page.getByTestId('binding-kind-service').check({ force: true });
  await page.getByTestId('binding-host').fill('backend01');
  await page.getByRole('option', { name: 'backend01' }).click();
  await page.getByTestId('binding-service').fill('db-con');
  await page.getByRole('option', { name: 'db-connection' }).click();

  await expect(page.getByTestId('save-state')).toContainText('Unsaved');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');

  await page.reload();
  await expect(page.locator('.react-flow__node')).toHaveCount(3);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  await expect(page.getByTestId('topo-node').filter({ hasText: 'proxy' })).toContainText('proxy01');
  await expect(page.getByTestId('save-state')).toContainText('All changes saved');
});

test('binding to a nonexistent service shows notfound in editor and view', async ({ page }) => {
  const id = await createMap(page, 'E2E notfound');
  await page.getByTestId('palette-server').click();
  await page.getByTestId('binding-kind-service').check({ force: true });
  await page.getByTestId('binding-host').fill('db01');
  await page.getByTestId('binding-host').press('Enter');
  await page.getByTestId('binding-service').fill('does-not-exist');
  await page.getByTestId('binding-service').press('Enter');
  await expect(page.getByTestId('binding-preview')).toHaveAttribute('data-state', 'notfound');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');
  await page.goto(`/maps/${id}`);
  await expect(page.getByTestId('topo-node').first()).toHaveAttribute('data-state', 'notfound');
});

test('two tabs editing the same map: the second save gets a conflict', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const id = await createMap(a, 'E2E conflict');
  const b = await ctx.newPage();
  await b.goto(`/maps/${id}/edit`);
  await expect(b.getByTestId('map-name')).toHaveValue('E2E conflict');

  await a.getByTestId('palette-proxy').click();
  await a.getByTestId('save').click();
  await expect(a.getByTestId('save-state')).not.toContainText('Unsaved');

  await b.getByTestId('palette-database').click();
  await b.getByTestId('save').click();
  await expect(b.getByTestId('conflict')).toBeVisible();

  // Nothing was silently overwritten.
  const saved = await (await a.request.get(`/api/maps/${id}`)).json();
  expect(saved.nodes).toHaveLength(1);
  expect(saved.nodes[0].icon).toBe('proxy');
  await ctx.close();
});

test('kiosk mode hides controls and shows the map', async ({ page }) => {
  const id = await demoMapId(page);
  await page.goto(`/maps/${id}?kiosk=1`);
  await expect(page.getByTestId('view-title')).toBeVisible();
  await expect(page.getByTestId('edit-link')).toHaveCount(0);
  await expect(page.locator('.app-header')).toHaveCount(0);
});

test('import/export round trip and delete with confirmation', async ({ page }) => {
  const id = await demoMapId(page);
  const exported = await (await page.request.get(`/api/maps/${id}/export`)).json();
  await page.goto('/');
  await page.getByTestId('import-file').setInputFiles({
    name: 'demo.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...exported, name: 'Imported demo' })),
  });
  const row = page.getByTestId('map-row').filter({ hasText: 'Imported demo' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByTestId('confirm').click();
  await expect(row).toHaveCount(0);
});

test('undo and redo in the editor', async ({ page }) => {
  await createMap(page, 'E2E undo');
  await page.getByTestId('palette-proxy').click();
  await page.getByTestId('palette-database').click();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await page.getByTestId('canvas').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
});

/** Moves a node on the canvas by dragging its icon area. */
async function dragNode(page: Page, label: string, dx: number, dy: number) {
  const b = (await page.locator('.react-flow__node').filter({ hasText: label }).first().boundingBox())!;
  await page.mouse.move(b.x + 25, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 25 + dx, b.y + b.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

async function addNode(page: Page, palette: string, label: string, dx: number, dy: number) {
  await page.getByTestId(`palette-${palette}`).click();
  await page.getByTestId('prop-label').fill(label);
  await dragNode(page, label, dx, dy);
}

test('version history: every save is a version; preview and restore an old one', async ({ page }) => {
  await createMap(page, 'E2E history');
  await page.getByTestId('palette-proxy').click();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');
  await page.getByTestId('map-name').fill('E2E history renamed');
  await page.getByTestId('palette-database').click();
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');

  await page.getByTestId('history-toggle').click();
  const versions = page.getByTestId('version');
  await expect(versions).toHaveCount(3);
  await expect(versions.first()).toContainText('Renamed "E2E history" → "E2E history renamed"');
  await expect(versions.first()).toContainText('Added node "Database"');
  await expect(versions.last()).toContainText('Created');

  // Preview version 2 (one node), then restore it from the preview.
  await page.locator('[data-testid=version][data-version="2"]').getByTestId('version-preview').click();
  const preview = page.getByTestId('version-preview-canvas');
  await expect(preview).toBeVisible();
  await expect(preview.locator('.react-flow__node')).toHaveCount(1);
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('preview-restore').click();
  await expect(preview).toHaveCount(0);
  await expect(page.getByTestId('map-name')).toHaveValue('E2E history');
  await expect(page.locator('.react-flow__node')).toHaveCount(1);
  await expect(versions).toHaveCount(4);
  await expect(versions.first()).toContainText('Restored version 2');
});

test('copy, paste, duplicate and select all, also into another map', async ({ page }) => {
  await createMap(page, 'E2E clipboard A');
  await addNode(page, 'proxy', 'p1', -150, -100);
  await addNode(page, 'server', 's1', 150, 100);
  await connect(page, 'p1', 's1');
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  await page.getByTestId('canvas').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
  // The pasted copy is selected, so duplicating copies just those two.
  await page.keyboard.press('Control+d');
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.react-flow__node')).toHaveCount(4);
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');

  // Paste into a different map.
  await createMap(page, 'E2E clipboard B');
  await page.getByTestId('canvas').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Control+v');
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
});

test('align and distribute selected nodes', async ({ page }) => {
  await createMap(page, 'E2E align');
  await addNode(page, 'server', 'a1', -250, -60);
  await addNode(page, 'server', 'a2', 20, 80);
  await addNode(page, 'server', 'a3', 280, 0);
  const boxes = async () =>
    Promise.all(
      ['a1', 'a2', 'a3'].map(
        async (l) => (await page.locator('.react-flow__node').filter({ hasText: l }).boundingBox())!,
      ),
    );

  await page.getByTestId('canvas').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Control+a');
  await expect(page.getByTestId('align-tools')).toBeVisible();
  await page.getByTestId('align-top').click();
  let b = await boxes();
  expect(Math.abs(b[0]!.y - b[1]!.y)).toBeLessThan(1.5);
  expect(Math.abs(b[1]!.y - b[2]!.y)).toBeLessThan(1.5);

  await page.getByTestId('distribute-horizontal').click();
  b = (await boxes()).sort((p, q) => p.x - q.x);
  const gap1 = b[1]!.x - (b[0]!.x + b[0]!.width);
  const gap2 = b[2]!.x - (b[1]!.x + b[1]!.width);
  expect(Math.abs(gap1 - gap2)).toBeLessThan(2);

  // One undo step reverts the distribution.
  await page.keyboard.press('Control+z');
  const after = (await boxes()).sort((p, q) => p.x - q.x);
  expect(Math.abs(after[1]!.x - b[1]!.x)).toBeGreaterThan(0.5);
});

test('live indicator when the provider pushes events (mock)', async ({ page }) => {
  const id = await demoMapId(page);
  await page.goto(`/maps/${id}`);
  await expect(page.getByTestId('last-update')).toHaveText('● Live');
});

test('Ctrl+C on text outside the canvas keeps the browser copy working (review #8)', async ({ page }) => {
  await createMap(page, 'E2E native copy');
  await page.getByTestId('palette-proxy').click();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');
  await page.getByTestId('history-toggle').click();
  await page.evaluate(() => {
    (window as unknown as { copies: number }).copies = 0;
    document.addEventListener('copy', () => (window as unknown as { copies: number }).copies++);
  });
  // Select a line of text in the history panel (no node is selected) and copy it.
  await page.getByTestId('version').first().locator('.version-summary li').first().click({ clickCount: 3 });
  await page.keyboard.press('Control+c');
  expect(await page.evaluate(() => (window as unknown as { copies: number }).copies)).toBe(1);
});

test('an unfinished service binding blocks saving with a clear message (review #2)', async ({ page }) => {
  await createMap(page, 'E2E incomplete binding');
  await page.getByTestId('palette-server').click();
  await page.getByTestId('prop-label').fill('half-bound');
  await page.getByTestId('binding-kind-service').check({ force: true });
  await expect(page.getByText('Incomplete binding', { exact: true })).toBeVisible();
  await page.getByTestId('save').click();
  await expect(page.getByRole('alert')).toContainText('Finish or remove the Icinga binding of "half-bound"');
  await expect(page.getByTestId('save-state')).toContainText('Unsaved');
});

test('the view and kiosk rotation recover from failed requests (review #4)', async ({ page }) => {
  test.setTimeout(40_000);
  const id = await demoMapId(page);
  // The map request fails once (server blip), then works.
  let mapFailures = 0;
  await page.route(`**/api/maps/${id}`, (route) => (mapFailures++ === 0 ? route.abort() : route.continue()));
  // The first map-list request for the rotation fails too.
  let listFailures = 0;
  await page.route('**/api/maps', (route) =>
    route.request().method() === 'GET' && listFailures++ === 0 ? route.abort() : route.continue(),
  );
  await page.goto(`/maps/${id}?kiosk=1&rotate=5`);
  await expect(page.getByTestId('view-title')).toHaveText('Demo web application', { timeout: 10_000 });
  // First rotation attempt (5 s) fails; the next one (10 s) must still move on.
  await page.waitForURL((u) => !u.pathname.endsWith(id), { timeout: 15_000 });
  expect(page.url()).toContain('kiosk=1&rotate=5');
});
