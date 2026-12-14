import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import type { TopoMap } from '@icinga-monitoring-map/shared';
import { loadConfig, type Config } from '../src/config.js';
import { buildServices, type Services } from '../src/container.js';
import { createApp } from '../src/app.js';
import type { IcingaService } from '../src/services/icinga/IcingaService.js';

export const silentLog = pino({ level: 'silent' });

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ DATABASE_PATH: ':memory:', LOG_LEVEL: 'silent', ...env });
}

export async function testApp(env: Record<string, string> = {}, icinga?: IcingaService) {
  const config = testConfig(env);
  const services: Services = await buildServices(config, silentLog, icinga);
  const app = createApp({ config, log: silentLog, controllers: services.controllers, webDist: '/nonexistent' });
  return { app, services, config };
}

/** A small valid map document (proxy → backend → db). */
export function sampleMap(overrides: Partial<TopoMap> = {}): Omit<TopoMap, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
} {
  const proxy = randomUUID();
  const backend = randomUUID();
  const db = randomUUID();
  return {
    schemaVersion: 1,
    name: 'Sample',
    description: 'proxy → backend → db',
    nodes: [
      {
        id: proxy,
        kind: 'object',
        label: 'proxy01',
        icon: 'proxy',
        position: { x: 0, y: 0 },
        binding: { kind: 'host', host: 'proxy01' },
      },
      {
        id: backend,
        kind: 'object',
        label: 'backend01',
        icon: 'server',
        position: { x: 0, y: 150 },
        binding: { kind: 'host', host: 'backend01', includeServices: true },
      },
      {
        id: db,
        kind: 'object',
        label: 'db01',
        icon: 'database',
        position: { x: 0, y: 300 },
        binding: { kind: 'service', host: 'db01', service: 'disk' },
      },
    ],
    edges: [
      {
        id: randomUUID(),
        source: proxy,
        target: backend,
        label: 'HTTP',
        binding: { kind: 'service', host: 'proxy01', service: 'backend-http' },
        arrow: 'forward',
      },
      {
        id: randomUUID(),
        source: backend,
        target: db,
        label: 'MySQL :3306',
        binding: { kind: 'service', host: 'backend01', service: 'db-connection' },
        style: 'dashed',
      },
    ],
    ...overrides,
  };
}
