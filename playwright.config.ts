import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const PORT = 3997;
const dbPath = path.join(os.tmpdir(), `icinga-monitoring-map-e2e-${process.pid}.sqlite`);

/** E2e suite. Runs against the built app: `npm run build && npm run test:e2e`. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  // Supported browsers: Chrome, Firefox and Edge; Edge is Chromium. Both projects share
  // one server and database and run one after the other.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: 'node apps/server/dist/index.js',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DATABASE_PATH: dbPath,
      POLL_INTERVAL_SEC: '2',
      MOCK_FLIP_INTERVAL_SEC: '3600',
      ICINGA_WEB_URL: 'https://icinga.example.com/icingaweb2',
      LOG_LEVEL: 'warn',
    },
  },
});
