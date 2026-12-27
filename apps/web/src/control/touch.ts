// The ways of touching the print, besides the plain drag. Pure: no DOM and no timers.
import { longestMs, type Grant } from '@concurrent/core';
import { clamp, clampLevel } from './gesture';

export const TOUCHES = ['arrastre', 'anillos', 'toque', 'azar', 'ritmo', 'corazon', 'juegos'] as const;
export type Touch = (typeof TOUCHES)[number];

/** Share of the cap in each ring, from the centre out. */
const RINGS = [0.2, 0.3, 0.5, 0.65, 1];
export const ringLevels = (cap: number) => RINGS.map((share) => clampLevel(share * cap, cap));
/** `radius` is 0 at the centre of the print and 1 on its edge. */
export const levelForRing = (radius: number, cap: number) =>
  ringLevels(cap)[Math.min(RINGS.length - 1, Math.max(0, Math.floor(radius * RINGS.length)))]!;

export const RHYTHMS = ['pulso', 'ola', 'subida', 'latido', 'escalones'] as const;
export type Rhythm = (typeof RHYTHMS)[number];
type Range = readonly [low: number, high: number];

/** Length of one turn at normal speed, and its height from 0 to 1 along the turn. Null is a rest. */
const SHAPES: Record<Rhythm, { ms: number; at: (turn: number) => number | null }> = {
  pulso: { ms: 1000, at: (x) => (x < 0.5 ? 1 : null) },
  ola: { ms: 3000, at: (x) => 0.5 - 0.5 * Math.cos(2 * Math.PI * x) },
  subida: { ms: 4000, at: (x) => x },
  latido: { ms: 1100, at: (x) => (x < 0.2 ? 1 : x >= 0.32 && x < 0.52 ? 0.6 : null) },
  escalones: { ms: 4000, at: (x) => Math.floor(x * 5) / 4 },
};
export const heightAt = (rhythm: Rhythm, turn: number) => SHAPES[rhythm].at(turn);

/** The rhythm itself. It keeps its place in the turn when the speed changes under it. */
export function player(settings: () => { rhythm: Rhythm; speed: number; range: Range }) {
  let last = 0;
  let turn = 0;
  return (ms: number) => {
    const { rhythm, speed, range } = settings();
    turn = (turn + ((ms - last) / SHAPES[rhythm].ms) * (speed / 100)) % 1;
    last = ms;
    const height = SHAPES[rhythm].at(turn);
    return height === null ? 0 : Math.round(range[0] + (range[1] - range[0]) * height);
  };
}

export const MIN_TAP_MS = 300;
export const MAX_TAP_MS = 10_000;
/** The longest tap this person can choose. */
export const maxTapMs = ({ grant }: { grant: Pick<Grant, 'maxDuration'> }) => clamp(longestMs(grant), MIN_TAP_MS, MAX_TAP_MS);
/** How long to send for. It lets go just before the limit would cut it. */
export const tapMs = ({ grant }: { grant: Pick<Grant, 'maxDuration'> }, ms: number) => Math.max(MIN_TAP_MS, Math.min(ms, longestMs(grant) - 150));
/** One draw of Azar: a level in the range, for a time up to `maxMs`. */
export const draw = (range: Range, maxMs: number, random = Math.random) => ({
  level: Math.round(range[0] + (range[1] - range[0]) * random()),
  ms: Math.round(MIN_TAP_MS + Math.max(0, maxMs - MIN_TAP_MS) * random()),
});
