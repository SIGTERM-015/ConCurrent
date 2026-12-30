import { DurableObject } from 'cloudflare:workers';
import type { Env } from './access';

/**
 * It will count the requests of one OpenShock account, for the sessions of all of its devices. Nothing asks it yet: Cloudflare takes
 * no Worker without a Durable Object that the server has, so there has to be a release with it to go back to from the one that
 * uses it.
 */
export class AccountBudget extends DurableObject<Env> {}
