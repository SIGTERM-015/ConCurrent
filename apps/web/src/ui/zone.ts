// The Worker checks schedules in UTC. People read and write them in their own time.
import type { Grant } from '@concurrent/core';

export type Window = NonNullable<Grant['schedule']>[number];

const DAY = 1440;
const WEEK = 7 * DAY;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Moves a weekly window by some minutes, across midnight and the end of the week when it has to. */
export function shiftWindow({ day, start, end }: Window, by: number): Window {
  const at = (day * DAY + minutes(start) + by + WEEK) % WEEK;
  return { day: Math.floor(at / DAY), start: clock(at % DAY), end: clock((minutes(end) + by + DAY) % DAY) };
}

/** Today's difference between this phone and UTC. A change of season moves saved windows by an hour. */
const offset = () => -new Date().getTimezoneOffset();
export const toLocal = (w: Window) => shiftWindow(w, offset());
export const toUtc = (w: Window) => shiftWindow(w, -offset());
