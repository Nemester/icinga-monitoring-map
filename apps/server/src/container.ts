import type { Logger } from 'pino';
import type { Config } from './config.js';
import { openDatabase, type Database } from './db.js';
import { HealthController } from './controllers/HealthController.js';
import { IcingaController } from './controllers/IcingaController.js';
import { MapController } from './controllers/MapController.js';
import { MockController } from './controllers/MockController.js';
import { StatusController } from './controllers/StatusController.js';
import type { Controllers } from './routes/index.js';
import type { IcingaService } from './services/icinga/IcingaService.js';
import { MockIcingaService } from './services/icinga/MockIcingaService.js';
import { RealIcingaService } from './services/icinga/RealIcingaService.js';
import { LookupService } from './services/LookupService.js';
import { MapService } from './services/MapService.js';
import { StatusService } from './services/StatusService.js';

export interface Services {
  db: Database;
  maps: MapService;
  icinga: IcingaService;
  mock: MockIcingaService | null;
  real: RealIcingaService | null;
  status: StatusService;
  lookup: LookupService;
  controllers: Controllers;
}

/**
 * Hand-wired constructor injection. Used by index.ts and by
 * the API tests, which may pass a different IcingaService.
 */
export async function buildServices(config: Config, log: Logger, icingaOverride?: IcingaService): Promise<Services> {
  const db = await openDatabase(config.databasePath);
  const maps = new MapService(db.sequelize, db.models, { versionLimit: config.mapVersionLimit });

  let mock: MockIcingaService | null = null;
  let real: RealIcingaService | null = null;
  let icinga: IcingaService;
  if (icingaOverride) {
    icinga = icingaOverride;
    if (icingaOverride instanceof MockIcingaService) mock = icingaOverride;
  } else if (config.icingaMode === 'mock') {
    icinga = mock = new MockIcingaService({ flipIntervalSec: config.mockFlipIntervalSec });
  } else {
    icinga = real = new RealIcingaService(
      {
        url: config.icingaUrl!,
        user: config.icingaUser!,
        password: config.icingaPassword!,
        caFile: config.icingaCaFile,
        insecureTls: config.icingaInsecureTls,
      },
      log.child({ component: 'icinga' }),
    );
  }

  const status = new StatusService(
    icinga,
    maps,
    {
      pollIntervalSec: config.pollIntervalSec,
      staleAfterSec: config.staleAfterSec,
      useEvents: config.icingaEvents,
      eventsFallbackPollSec: config.eventsFallbackPollSec,
    },
    log.child({ component: 'status' }),
  );
  const lookup = new LookupService(icinga);

  const controllers: Controllers = {
    health: new HealthController(config, icinga, maps, status),
    maps: new MapController(maps, status),
    icinga: new IcingaController(lookup),
    status: new StatusController(status),
    mock: mock && config.icingaMode === 'mock' ? new MockController(mock, status) : null,
  };
  return { db, maps, icinga, mock, real, status, lookup, controllers };
}
