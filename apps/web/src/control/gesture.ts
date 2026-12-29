// Pure gesture math for the print. No DOM, no timers: every number the control shows comes from here.
import { t } from '../ui/language';

export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

const MAX = t('Máximo', 'Max');
const WORDS: ReadonlyArray<readonly [number, string]> = [
  [0, t('Nada', 'Off')],
  [14, t('Leve', 'Faint')],
  [30, t('Suave', 'Light')],
  [49, t('Medio', 'Medium')],
  [69, t('Fuerte', 'Strong')],
  [89, t('Intenso', 'Intense')],
  [100, MAX],
];

/** The word for a level. Levels above the cap read as the cap's word: the cap is the last allowed word. */
export function levelWord(level: number, cap: number): string {
  const n = Math.min(clamp(Math.round(level), 0, 100), cap);
  for (const [upTo, word] of WORDS) if (n <= upTo) return word;
  return MAX;
}

/** Fraction of the print's height the finger travels up to reach an agreed cap. */
const REACH = 0.4;
/** Exponent of the resistance curve: >1 means each step toward the cap costs more travel than the last. */
const STIFFNESS = 1.55;
/** Levels lost per full print height when dragging down, below the starting point. */
const DOWN_RATE = 78;

/**
 * Level for a vertical drag. `travel` is the upward distance as a fraction of the print height
 * (negative when dragging down). Going up eases out toward the cap and stops dead on it.
 */
export function levelForTravel(travel: number, start: number, cap: number): number {
  const raw =
    travel >= 0
      ? start + (cap - start) * (1 - (1 - clamp(travel / REACH)) ** STIFFNESS)
      : start + travel * DOWN_RATE;
  return clampLevel(raw, cap);
}

/** The owner has no cap to feel, so their drag is even: the whole range over one print height, both ways. */
export const ownerLevelForTravel = (travel: number, start: number) => clampLevel(start + travel * 100, 100);

/** Round and hold a requested level inside 0..cap. Every input path (drag, keys, dial) goes through it. */
export const clampLevel = (level: number, cap: number) => clamp(Math.round(level), 0, clamp(cap, 0, 100));

/**
 * Several devices together: the level of one that goes along, for `level` on the one that leads. It is the same share of its
 * own cap, rounded down, and at least 1 while the other is above 0. It multiplies first: 0.29 * 100 is less than 29.
 */
export function levelAlong(level: number, cap: number, theirs: number): number {
  const led = clampLevel(level, cap);
  const most = clampLevel(theirs, 100);
  return led === 0 || most === 0 ? 0 : Math.max(1, Math.floor((led * most) / cap));
}
/** The level that is this share of a cap, from 0 to 100. It never goes over the share. */
export const levelForShare = (share: number, cap: number) => Math.floor((clamp(share, 0, 100) * cap) / 100);
/** What to keep of a level, so that `levelForShare` gives it back. */
export const shareToKeep = (level: number, cap: number) => (cap > 0 ? Math.ceil((clampLevel(level, cap) * 100) / cap) : 0);
/** The share to show. Only the cap is 100. */
export const shareShown = (level: number, cap: number) => (cap > 0 ? Math.round((clampLevel(level, cap) * 100) / cap) : 0);

export type Haptic = number | number[];

/** Vibration pattern when the level moves from `prev` to `next`, or null for none. The cap gets a stronger double knock. */
export function hapticFor(prev: number, next: number, cap: number): Haptic | null {
  if (next === prev) return null;
  if (next === cap) return [22, 18, 55];
  if (Math.floor(next / 5) !== Math.floor(prev / 5)) return next > 48 ? 15 : 7;
  return null;
}
