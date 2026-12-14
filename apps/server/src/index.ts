import type { Server } from 'node:http';
import path from 'node:path';
import { ConfigError, LEGACY_DB_FILE, loadConfig, loadDotEnv, type Config } from './config.js';
import { createLogger } from './logger.js';
import { buildServices } from './container.js';
import { createApp } from './app.js';
import { seedDemoMap } from './seed.js';

async function main(): Promise<void> {
  loadDotEnv();
  let config: Config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const log = createLogger(config.logLevel);
  if (config.icingaMode === 'real' && config.icingaInsecureTls) {
    log.warn('ICINGA_INSECURE_TLS=true: TLS certificate verification for Icinga is DISABLED. Use for testing only.');
  }

  if (path.basename(config.databasePath) === LEGACY_DB_FILE) {
    log.warn(
      { db: config.databasePath },
      'Using the database file from before the rename. Rename it to icinga-monitoring-map.sqlite when convenient.',
    );
  }

  const services = await buildServices(config, log);
  if (config.icingaMode === 'mock') {
    if (await seedDemoMap(services.maps)) log.info('Database was empty: imported the demo map');
    services.mock!.start();
  }
  services.status.start();

  const app = createApp({ config, log, controllers: services.controllers });
  const server: Server = app.listen(config.port, () => {
    log.info(
      { port: config.port, mode: config.icingaMode, auth: config.authMode, db: config.databasePath },
      `Icinga Monitoring Map listening on http://localhost:${config.port}`,
    );
  });
  // SSE connections are long-lived; don't let the default timeouts cut them.
  server.requestTimeout = 0;
  server.headersTimeout = 65_000;

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'Shutting down');
    services.status.stop();
    services.mock?.stop();
    server.closeAllConnections();
    server.close(() => {
      void Promise.all([services.db.close(), services.real?.close()]).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
