import type { PulseTiming, Way } from '@concurrent/core';
import type { Lane } from './connections';
import { owed, type Debt } from './limits';

/** Requests that may go out faster than the provider's pace before new ones wait. */
const BURST = 10;
/** What each device in use takes between two pulses when an account has several. It is more than `changeMs`, so that the looks at their hubs fit too. */
const SHARE_MS = 700;
/** No pulse is longer, however many there are: one whose stop does not arrive goes on until it ends. With more than three devices there are gaps instead. */
const LONGEST_MS = 2100;
/** How long a device counts as in use after its last request, and how long it counts on what it was last told of the others. */
const IN_USE_MS = 15_000;

// The cap keeps a flood of stops from holding back later output for more than a few seconds.
const debtOf = (requests: number): Debt => ({ count: Math.min(requests, 2 * BURST), at: Date.now() });

/** What an account says to one of its devices: what all of them owe, and how many others are in use. */
export type Shared = { owed: number; others: number };
/** The requests of one account, for all of its devices. One is paid off every `everyMs`. */
export class AccountCount {
  #debt = debtOf(0);
  /** Until when each device counts as in use. */
  readonly #busy = new Map<string, number>();

  constructor(private readonly everyMs: number) {}

  spend(device: string, requests: number, inUse: boolean): Shared {
    const now = Date.now();
    this.#debt = debtOf(owed(this.#debt, this.everyMs) + requests);
    if (inUse) this.#busy.set(device, now + IN_USE_MS);
    else this.#busy.delete(device);
    for (const [one, until] of this.#busy) if (until <= now) this.#busy.delete(one);
    return { owed: owed(this.#debt, this.everyMs), others: this.#busy.size - Number(this.#busy.has(device)) };
  }
}

type Paced = Pick<Lane, 'way' | 'timing' | 'quota'>;
/** What is known here of one way, or of an account. `spent` is every request so far, to know which ones an answer does not have yet. */
type Count = { debt: Debt; spent: number; others: number; until: number };
/**
 * The requests of one device. Those of an account that has a limit are told to whoever counts for all of its devices, and
 * nothing waits for the answer: it corrects what was counted here. Without one, what was counted here holds.
 */
export class Budget {
  readonly #counts = new Map<Way | string | null, Count>();

  constructor(private readonly tell: (quota: string, requests: number, inUse: boolean) => Promise<Shared>) {}

  #of({ quota, way }: Paced) {
    const key = quota ?? way;
    const count = this.#counts.get(key) ?? { debt: debtOf(0), spent: 0, others: 0, until: 0 };
    this.#counts.set(key, count);
    return count;
  }
  /** How many other devices of its account are in use, as far as is known. */
  others(lane: Paced) {
    const { others, until } = this.#of(lane);
    return Date.now() < until ? others : 0;
  }
  /** The timing of `lane` with what the others of its account leave. */
  timing(lane: Paced): PulseTiming {
    const others = this.others(lane);
    if (!others) return lane.timing;
    const renewMs = Math.max(lane.timing.renewMs, SHARE_MS * (1 + others));
    return { ...lane.timing, renewMs, pulseMs: Math.max(lane.timing.pulseMs, Math.min(renewMs, LONGEST_MS)) };
  }
  /** `inUse` is whether an output goes that way, also one at rest. */
  spend(lane: Paced, requests: number, inUse: boolean) {
    const count = this.#of(lane);
    count.debt = debtOf(owed(count.debt, lane.timing.changeMs) + requests);
    if (!lane.quota) return;
    const spent = (count.spent += requests);
    this.tell(lane.quota, requests, inUse).then(
      (shared) => {
        count.debt = debtOf(shared.owed + count.spent - spent);
        count.others = shared.others;
        count.until = Date.now() + IN_USE_MS;
      },
      (error) => console.error('budget', error),
    );
  }
  /**
   * When the budget has room for a pulse that is not a renewal. Stops never ask. The others wait for the same moment, and each
   * may send a pulse and its stop before anybody here knows.
   */
  roomAt(lane: Paced) {
    const room = Math.max(0, BURST - 2 * this.others(lane));
    return Date.now() + (owed(this.#of(lane).debt, lane.timing.changeMs) - room) * lane.timing.changeMs;
  }
}
