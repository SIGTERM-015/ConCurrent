import type { Account, DeviceDriver, DriverDependencies, DriverKind, PulseTiming } from '@concurrent/core';
import { listOpenShockShockers, OPENSHOCK_TIMING, OpenShockDriver } from './openshock.ts';
import { listPiShockShockers, PISHOCK_LIVE_TIMING, PiShockDriver } from './pishock.ts';

/** How `keepAwake()` of PiShock does it, for whoever else has one of its shockers. */
export { NUDGE_MS, SILENCE_MS } from './pishock.ts';

/** The pace of a provider at its best. */
export const timingFor = (kind: DriverKind): PulseTiming => (kind === 'pishock' ? PISHOCK_LIVE_TIMING : OPENSHOCK_TIMING);

/** Throws when `remoteId` does not belong to that provider. */
export const createDriver = (account: Account, remoteId: string, deps?: DriverDependencies): DeviceDriver =>
  account.kind === 'pishock' ? new PiShockDriver(account, remoteId, deps) : new OpenShockDriver(account, remoteId, deps);

/** Shockers the account can use, its own and shared ones. A good answer also proves the credentials work. */
export const listShockers = (account: Account, deps?: DriverDependencies) =>
  account.kind === 'pishock' ? listPiShockShockers(account, deps) : listOpenShockShockers(account, deps);
