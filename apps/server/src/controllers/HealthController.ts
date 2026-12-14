import type { Request, Response } from 'express';
import type { HealthResponse, UiConfig } from '@icinga-monitoring-map/shared';
import type { Config } from '../config.js';
import type { IcingaService } from '../services/icinga/IcingaService.js';
import type { MapService } from '../services/MapService.js';
import type { StatusService } from '../services/StatusService.js';
import { formatMetrics } from '../services/metrics.js';
import { APP_VERSION } from '../version.js';

export class HealthController {
  constructor(
    private readonly config: Config,
    private readonly icinga: IcingaService,
    private readonly maps: MapService,
    private readonly status: StatusService,
    private readonly startedAt = Date.now(),
  ) {}

  /** Prometheus metrics of the app itself (D-39). */
  metrics = async (_req: Request, res: Response): Promise<void> => {
    const body = formatMetrics({
      version: APP_VERSION,
      mode: this.config.icingaMode,
      maps: await this.maps.count(),
      status: this.status.stats(),
      uptimeSeconds: (Date.now() - this.startedAt) / 1000,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain; version=0.0.4; charset=utf-8').send(body);
  };

  health = async (_req: Request, res: Response): Promise<void> => {
    const icinga = await this.icinga.healthCheck();
    const body: HealthResponse = { status: 'ok', mode: this.config.icingaMode, icinga, version: APP_VERSION };
    res.json(body);
  };

  uiConfig = (_req: Request, res: Response): void => {
    const body: UiConfig = {
      mode: this.config.icingaMode,
      pollIntervalSec: this.config.pollIntervalSec,
      staleAfterSec: this.config.staleAfterSec,
      icingaWebUrl: this.config.icingaWebUrl,
      canEdit: res.locals.role === 'editor',
      authMode: this.config.authMode,
    };
    res.json(body);
  };
}
