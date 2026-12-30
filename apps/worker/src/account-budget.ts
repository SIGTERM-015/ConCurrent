import { DurableObject } from 'cloudflare:workers';
import { timingFor } from '@concurrent/drivers';
import type { Env } from './access';
import { AccountCount } from './budget';

/**
 * Counts the requests of one OpenShock account, for the sessions of all of its devices. It decides nothing and keeps nothing:
 * after a while without requests there is nothing left to count.
 */
export class AccountBudget extends DurableObject<Env> {
  private readonly count = new AccountCount(timingFor('openshock').changeMs);

  spend(device: string, requests: number, inUse: boolean) {
    return this.count.spend(device, requests, inUse);
  }
}
