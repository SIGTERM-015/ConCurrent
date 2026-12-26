// Pure gesture math for the print. No DOM, no timers: every number the control shows comes from here.

export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

const WORDS: ReadonlyArray<readonly [number, string]> = [
  [0, 'Calma'],
  [14, 'Leve'],
  [30, 'Suave'],
  [49, 'Medio'],
  [69, 'Firme'],
  [89, 'Intenso'],
  [100, 'Máximo'],
];

/** The Spanish word for a level. Levels above the cap read as the cap's word: the cap is the last allowed word. */
export function levelWord(level: number, cap: number): string {
  const n = Math.min(clamp(Math.round(level), 0, 100), cap);
  for (const [upTo, word] of WORDS) if (n <= upTo) return word;
  return 'Máximo';
}

/** Fraction of the print's height the finger travels up to reach an agreed cap. */
export const REACH = 0.4;
/** Exponent of the resistance curve: >1 means each step toward the cap costs more travel than the last. */
export const STIFFNESS = 1.55;
/** Levels lost per full print height when dragging down, below the starting point. */
export const DOWN_RATE = 78;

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

/** Round and hold a requested level inside 0..cap. Every input path (drag, keys, stepper) goes through it. */
export const clampLevel = (level: number, cap: number) => clamp(Math.round(level), 0, clamp(cap, 0, 100));

/** Keyboard and stepper: one step from the current level, same clamp as the drag. */
export const stepLevel = (level: number, delta: number, cap: number) => clampLevel(level + delta, cap);

/** How much the ridges near the contact point widen: more pressure and more level, wider ink. */
export function ridgeLoad(pressure: number, level: number, cap: number): number {
  return 0.04 + 0.05 * clamp(pressure) + (cap > 0 ? 0.04 * clamp(level / cap) : 0);
}

export type Haptic = number | number[];

/** Vibration pattern when the level moves from `prev` to `next`, or null for none. The cap gets a stronger double knock. */
export function hapticFor(prev: number, next: number, cap: number): Haptic | null {
  if (next === prev) return null;
  if (next === cap) return [22, 18, 55];
  if (Math.floor(next / 5) !== Math.floor(prev / 5)) return next > 48 ? 15 : 7;
  return null;
}
