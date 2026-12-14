import type { NameEntry } from '@icinga-monitoring-map/shared';
import { searchNames, type IcingaService } from './icinga/IcingaService.js';

/** Binding-picker search: filters the provider's (cached) name lists on the server. */
export class LookupService {
  constructor(private readonly icinga: IcingaService) {}

  async searchHosts(q: string): Promise<NameEntry[]> {
    return searchNames(await this.icinga.listHosts(), q);
  }

  async searchServices(host: string, q: string): Promise<NameEntry[]> {
    return searchNames(await this.icinga.listServices(host), q);
  }
}
