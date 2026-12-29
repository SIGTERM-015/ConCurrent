// The two mini-games, without DOM or timers. What they send goes out like any other touch, on the live link.
import { allowedModes, type Device } from '../api/client';
import { t } from '../ui/language';

export const GAMES = ['roulette', 'guess'] as const;
export type Game = (typeof GAMES)[number];

/** Whether there is any game for this person on this device. */
export const playable = (device: Device) => (device.owner || device.grant.games) && allowedModes(device).length > 0;

export const CHAMBERS = 6;
/** One of the six chambers is live. `pulled` counts the ones already tried. */
export type Roulette = { live: number; pulled: number };

export const newRoulette = (random = Math.random): Roulette => ({ live: Math.floor(random() * CHAMBERS), pulled: 0 });
export const fired = ({ live, pulled }: Roulette) => pulled > live;
/** Try the next chamber. After the live one, a new round begins with this pull. */
export const pull = (round: Roulette, random = Math.random): Roulette => {
  const from = fired(round) ? newRoulette(random) : round;
  return { ...from, pulled: from.pulled + 1 };
};

/** A level sent in secret, then marked by whoever felt it. */
export type Guess = { step: 'ready' } | { step: 'guessing'; target: number; guess: number | null } | { step: 'told'; target: number; guess: number };

export function howClose(target: number, guess: number): string {
  const distance = Math.abs(target - guess);
  if (distance === 0) return t('Exacto', 'Exact');
  if (distance <= 5) return t('Casi', 'Very close');
  return distance <= 15 ? t('Cerca', 'Close') : t('Lejos', 'Far off');
}
