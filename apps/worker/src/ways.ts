import type { Way } from '@concurrent/core';
import { NOT_CONNECTED } from './cable';
import type { Failure, Lane, Ways } from './connections';

export type Choice = { way?: Way; failover?: boolean };
/** Where an output goes, and where it went. */
export type Course = {
  /** What the newest message asked for. */
  choice: Choice;
  /** The account it began with, or the simulator. It never moves to something that was linked later. */
  link: string | null;
  /** The way to try first. Null until the first pulse, and again when somebody chooses another. */
  first: Way | null;
  /** The way of the last pulse. */
  way: Way | null;
  /** The ways that failed. It never goes back to them, so that it does not jump back and forth. */
  failed: Way[];
  /** Why the last attempt failed. Null again once one arrives. */
  failure: Failure | null;
};

const SIMULATOR = 'simulator';
export const isSimulated = ({ cables, account }: Ways) => !cables.length && !account;
export const linkOf = (ways: Ways) => (isSimulated(ways) ? SIMULATOR : (ways.account?.link ?? null));
export const courseOf = (link: string | null, choice: Choice): Course => ({ choice, link, first: null, way: null, failed: [], failure: null });
export function steer(course: Course, choice: Choice) {
  if (choice.way !== course.choice.way) course.first = null;
  course.choice = choice;
}

const MISSING: Record<Way, Failure> = {
  usb: { error: 'send_failed', detail: NOT_CONNECTED },
  wifi: { error: 'send_failed', detail: 'No account is linked' },
};

/**
 * Where the next pulse goes, or why there is nowhere left. `lanes` are the ways that the device has now, USB first. When
 * `lane` is not the way in `first`, that one is missing, out of reach or failed before.
 */
export function pick<L extends Pick<Lane, 'way' | 'link' | 'down'>>({ choice, link, first: known, way, failed, failure }: Course, lanes: L[]): { lane: L; first: Way | null } | Failure {
  const mine = lanes.filter((lane) => (lane.way === 'usb' ? link !== SIMULATOR : lane.link === link));
  const [any] = mine;
  if (!any) return { error: 'cancelled' };
  if (any.way === null) return { lane: any, first: null };
  const first = choice.way ?? known ?? (mine.find(({ down }) => !down) ?? mine.at(-1)!).way!;
  const up = mine.filter((lane) => !lane.down && !failed.includes(lane.way!));
  const other = up.find((lane) => lane.way !== first);
  // Once the other one took over it goes on, also when that is not wanted any more.
  const tookOver = failed.includes(first) && other?.way === way;
  const lane = up.find((lane) => lane.way === first) ?? (choice.failover !== false || tookOver ? other : undefined);
  if (lane) return { lane, first };
  // The way that it was on was turned off.
  if (way && !mine.some((lane) => lane.way === way)) return { error: 'cancelled' };
  return failure ?? mine.find((lane) => lane.way === first)?.down ?? MISSING[first];
}
