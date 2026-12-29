// Light or dark, and for which colour vision. index.html settles `data-theme` and `data-vision` before the first paint, this
// keeps them right afterwards.
import { storedText } from './stored';

const storedTheme = storedText('concurrent-theme');
const storedVision = storedText('concurrent-vision');

export const THEMES = ['auto', 'light', 'dark'] as const;
/** What the person chose. `auto` goes with the system. */
export type Theme = (typeof THEMES)[number];

export const VISIONS = ['normal', 'cvd', 'achroma'] as const;
/** Whose eyes the colours are for. `cvd` is who confuses some of them, wholly or in part, and `achroma` who sees none. */
export type Vision = (typeof VISIONS)[number];

const listeners = new Set<() => void>();
let chosen: Theme = 'auto';
let eyes: Vision = 'normal';

function saved<T extends string>(stored: typeof storedTheme, all: readonly [T, ...T[]]): T {
  const was = stored.read();
  return all.find((one) => one === was) ?? all[0];
}

function keep(stored: typeof storedTheme, next: string) {
  stored.write(next);
  apply();
}

export const theme = () => chosen;
export const vision = () => eyes;
export const isDark = () => document.documentElement.dataset.theme === 'dark';

export function setTheme(next: Theme) {
  chosen = next;
  keep(storedTheme, next);
}

export function setVision(next: Vision) {
  eyes = next;
  keep(storedVision, next);
}

/** Tells whoever paints by hand, such as the print, that the colours changed. */
export function onTheme(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A colour of styles.css as it is now, for what cannot read CSS variables. */
export const color = (name: 'paper' | 'ink' | 'muted' | 'bad' | 'print' | 'print-hot') => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

const system = () => matchMedia('(prefers-color-scheme: dark)');

function apply() {
  document.documentElement.dataset.theme = chosen === 'auto' ? (system().matches ? 'dark' : 'light') : chosen;
  document.documentElement.dataset.vision = eyes;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color('paper'));
  for (const listener of listeners) listener();
}

export function startTheme() {
  chosen = saved(storedTheme, THEMES);
  eyes = saved(storedVision, VISIONS);
  system().addEventListener('change', apply);
  apply();
}
