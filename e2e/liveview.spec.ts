import { expect, test, type Page } from '@playwright/test';

/** Problem list, impact highlighting, drill-down maps and the metrics endpoint. */

async function mapId(page: Page, name: string): Promise<string> {
  const maps = (await (await page.request.get('/api/maps')).json()) as { id: string; name: string }[];
  return maps.find((m) => m.name === name)!.id;
}

const force = (page: Page, key: string, state: string, output?: string) =>
  page.request.post('/api/mock/state', { data: { key, state, ...(output ? { output } : {}) } });

const node = (page: Page, label: string) =>
  page
    .getByTestId('topo-node')
    .filter({ has: page.locator('.topo-node-label', { hasText: new RegExp(`^${label}$`) }) });

test('problem list shows current problems worst first and zooms to a picked one', async ({ page }) => {
  await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
  const list = page.getByTestId('problem-list');
  const rows = list.getByTestId('problem-row');
  // Demo: backend01 (critical, acknowledged), its Redis connection, cache01 (unreachable).
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute('data-state', 'critical');
  await expect(rows.last()).toContainText('cache01');
  await expect(page.getByTestId('toggle-problems')).toHaveText('Problems (3)');

  try {
    await force(page, 'backend02!db-connection', 'critical', 'Connection refused');
    // The connection and backend02 (bound with all its services) both turn critical.
    await expect(rows).toHaveCount(5, { timeout: 4_000 });
    // Unhandled criticals come before the acknowledged one.
    for (const i of [0, 1]) {
      await expect(rows.nth(i)).toHaveAttribute('data-state', 'critical');
      await expect(rows.nth(i)).not.toHaveClass(/st-handled/);
    }
    await expect(rows.nth(2)).toHaveClass(/st-handled/);
    const connection = rows.filter({ hasText: 'MySQL :3306 (backend02 → db01)' });
    await expect(connection).toContainText('Connection refused');

    await connection.click();
    await expect(node(page, 'backend02')).toHaveClass(/flash/);
  } finally {
    await force(page, 'backend02!db-connection', 'ok');
  }
  await expect(rows).toHaveCount(3, { timeout: 4_000 });
});

test('the problem list can be hidden and stays hidden after a reload', async ({ page }) => {
  await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
  await expect(page.getByTestId('problem-list')).toBeVisible();
  await page.getByTestId('toggle-problems').click();
  await expect(page.getByTestId('problem-list')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('view-title')).toHaveText('Demo web application');
  await expect(page.getByTestId('problem-list')).toHaveCount(0);
  await page.getByTestId('toggle-problems').click();
  await expect(page.getByTestId('problem-list')).toBeVisible();
});

test('kiosk mode shows the problem list only with problems=1', async ({ page }) => {
  const id = await mapId(page, 'Demo web application');
  await page.goto(`/maps/${id}?kiosk=1`);
  await expect(page.getByTestId('topo-node').first()).toBeVisible();
  await expect(page.getByTestId('problem-list')).toHaveCount(0);
  await page.goto(`/maps/${id}?kiosk=1&problems=1`);
  await expect(page.getByTestId('problem-row')).toHaveCount(3);
  await expect(page.getByTestId('problem-list').getByTitle('Hide the problem list')).toHaveCount(0);
});

test('impact: nodes that depend on a down node are outlined and name the cause', async ({ page }) => {
  await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
  // cache01 is unreachable in the demo: proxy01 depends on it through backend01.
  await expect(node(page, 'proxy01')).toHaveClass(/impacted/);
  await expect(node(page, 'backend02')).not.toHaveClass(/impacted/);
  // A down node is not "impacted": its own state says it.
  await expect(node(page, 'cache01')).not.toHaveClass(/impacted/);

  try {
    await force(page, 'db01', 'critical');
    await expect(node(page, 'backend02')).toHaveClass(/impacted/, { timeout: 4_000 });
    await node(page, 'backend02').hover();
    await expect(page.getByTestId('tooltip-impact')).toHaveText('Affected by: db01');

    await page.getByTestId('toggle-impact').click();
    await expect(page.locator('.topo-node.impacted')).toHaveCount(0);
    await page.getByTestId('toggle-impact').click();
    await expect(node(page, 'backend02')).toHaveClass(/impacted/);
  } finally {
    await force(page, 'db01', 'ok');
  }
  await expect(node(page, 'backend02')).not.toHaveClass(/impacted/, { timeout: 4_000 });
});

test('drill-down: the demo group opens its detail map, and back returns', async ({ page }) => {
  await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
  const group = page.getByTestId('topo-group').filter({ hasText: 'Data tier' });
  await expect(group.getByTestId('map-link-marker')).toBeVisible();
  await group.locator('.topo-group-label').hover();
  await expect(page.getByTestId('status-tooltip')).toContainText('Click to open map “Demo data tier”');
  await group.locator('.topo-group-label').click({ force: true });

  await expect(page.getByTestId('view-title')).toHaveText('Demo data tier');
  await expect(node(page, 'db02')).toBeVisible();
  await page.getByTestId('drill-back').click();
  await expect(page.getByTestId('view-title')).toHaveText('Demo web application');
});

test('drill-down links are set in the editor and saved with the map', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('new-map').click();
  await page.getByTestId('dialog-name').fill('E2E overview');
  await page.getByTestId('dialog-submit').click();
  await page.waitForURL(/\/maps\/[0-9a-f-]+\/edit$/);
  const id = page.url().split('/maps/')[1]!.split('/')[0]!;

  await page.getByTestId('palette-server').click();
  await page.getByTestId('prop-label').fill('web tier');
  await page.getByTestId('prop-link-map').selectOption({ label: 'Demo web application' });
  await expect(page.getByTestId('map-link-marker')).toBeVisible();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('save-state')).not.toContainText('Unsaved');

  const saved = (await (await page.request.get(`/api/maps/${id}`)).json()) as { nodes: { linkMapId?: string }[] };
  expect(saved.nodes[0]!.linkMapId).toBe(await mapId(page, 'Demo web application'));

  await page.goto(`/maps/${id}`);
  await node(page, 'web tier').click();
  await expect(page.getByTestId('view-title')).toHaveText('Demo web application');
  await expect(page.getByTestId('drill-back')).toHaveText('← E2E overview');
});

test('GET /api/metrics serves Prometheus metrics', async ({ request }) => {
  const r = await request.get('/api/metrics');
  expect(r.ok()).toBe(true);
  expect(r.headers()['content-type']).toContain('text/plain');
  const text = await r.text();
  expect(text).toContain('# TYPE icinga_monitoring_map_icinga_requests_total counter');
  expect(text).toMatch(/^icinga_monitoring_map_icinga_up 1$/m);
  expect(text).toMatch(/^icinga_monitoring_map_maps \d+$/m);
});

test.describe('on a touch screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'mobile emulation is Chromium-only');
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the first tap shows details, the second tap opens the linked map', async ({ page }) => {
    await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
    const label = page.getByTestId('topo-group').filter({ hasText: 'Data tier' }).locator('.topo-group-label');
    await label.tap({ force: true });
    await expect(page.getByTestId('status-tooltip')).toContainText('Tap again to open map “Demo data tier”');
    await expect(page.getByTestId('view-title')).toHaveText('Demo web application');
    // A second tap within ~300 ms is a double tap (zoom gesture), not a click.
    await page.waitForTimeout(500);
    await label.tap({ force: true });
    await expect(page.getByTestId('view-title')).toHaveText('Demo data tier');
  });

  test('the problem list sits below the map', async ({ page }) => {
    await page.goto(`/maps/${await mapId(page, 'Demo web application')}`);
    const list = (await page.getByTestId('problem-list').boundingBox())!;
    const canvas = (await page.locator('.react-flow').boundingBox())!;
    expect(list.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
    expect(list.width).toBeGreaterThan(350);
  });
});
