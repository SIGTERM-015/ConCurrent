import type { Account, DeviceDriver, DriverDependencies, DriverKind, PulseTiming, RadioView } from '@concurrent/core';
import type { NumberResult } from './http.ts';
import { listOpenShockShockers, OPENSHOCK_TIMING, OpenShockDriver, openShockNumber, openShockRadio } from './openshock.ts';
import { listPiShockShockers, PISHOCK_LIVE_TIMING, PiShockDriver, piShockNumber } from './pishock.ts';

export { greetOpenShock } from './openshock.ts';
export { readText } from './guarded.ts';
export type { SendFailure, SendResult } from './http.ts';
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

/** How a shocker is called by radio, for a hub that has to be told with each order over its cable. PiShock's hubs know it. */
export const radioOf = async (account: Account, remoteId: string, deps?: DriverDependencies): Promise<RadioView['radio']> =>
  account.kind === 'openshock' ? openShockRadio(account, remoteId, deps) : null;

/** The number that a cable key for the same shocker has. */
export const numberOf = (account: Account, remoteId: string, deps?: DriverDependencies): Promise<NumberResult> =>
  account.kind === 'pishock' ? piShockNumber(account, remoteId, deps) : openShockNumber(account, remoteId, deps);
