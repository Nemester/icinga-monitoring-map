import type { Request, Response } from 'express';
import type { MockStateInput } from '@icinga-monitoring-map/shared';
import { input } from '../middleware/validate.js';
import type { MockIcingaService } from '../services/icinga/MockIcingaService.js';
import type { StatusService } from '../services/StatusService.js';

/** Registered only in mock mode. */
export class MockController {
  constructor(
    private readonly mock: MockIcingaService,
    private readonly status: StatusService,
  ) {}

  setState = async (_req: Request, res: Response): Promise<void> => {
    const result = this.mock.setState(input<MockStateInput>(res, 'body'));
    // Push to open views right away instead of waiting for the next poll.
    await this.status.refresh();
    res.json(result);
  };
}
