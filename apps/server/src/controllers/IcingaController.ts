import type { Request, Response } from 'express';
import { input } from '../middleware/validate.js';
import type { LookupService } from '../services/LookupService.js';

export class IcingaController {
  constructor(private readonly lookup: LookupService) {}

  hosts = async (_req: Request, res: Response): Promise<void> => {
    const { q } = input<{ q: string }>(res, 'query');
    res.json(await this.lookup.searchHosts(q));
  };

  services = async (_req: Request, res: Response): Promise<void> => {
    const { host, q } = input<{ host: string; q: string }>(res, 'query');
    res.json(await this.lookup.searchServices(host, q));
  };
}
