import type { Way } from '@concurrent/core';
import type { Lane } from './connections';

/** Requests that may go out faster than the provider's pace before new ones wait. */
const BURST = 10;

type Paced = Pick<Lane, 'way' | 'timing'>;
/** The requests of each way that are not yet paid off, as counted at `at`. One is paid off every `changeMs`. */
export class Budget {
  readonly #debts = new Map<Way | null, { requests: number; at: number }>();

  #owed({ way, timing }: Paced) {
    const { requests, at } = this.#debts.get(way) ?? { requests: 0, at: 0 };
    return Math.max(0, requests - (Date.now() - at) / timing.changeMs);
  }
  spend(lane: Paced) {
    // The cap keeps a flood of stops from holding back later output for more than a few seconds.
    this.#debts.set(lane.way, { requests: Math.min(this.#owed(lane) + 1, 2 * BURST), at: Date.now() });
  }
  /** When the budget has room for a pulse that is not a renewal. Stops never ask. */
  roomAt(lane: Paced) {
    return Date.now() + (this.#owed(lane) - BURST) * lane.timing.changeMs;
  }
}
