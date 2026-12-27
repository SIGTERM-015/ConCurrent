// Light or dark. index.html settles `data-theme` before the first paint, this keeps it right afterwards.
const KEY = 'concurrent-tema';

export const THEMES = ['auto', 'light', 'dark'] as const;
/** What the person chose. `auto` goes with the system. */
export type Theme = (typeof THEMES)[number];

const listeners = new Set<() => void>();
let chosen: Theme = 'auto';

function saved(): Theme {
  try {
    const theme = localStorage.getItem(KEY);
    return THEMES.find((t) => t === theme) ?? 'auto';
  } catch {
    return 'auto';
  }
}

export const theme = () => chosen;
export const isDark = () => document.documentElement.dataset.theme === 'dark';

export function setTheme(next: Theme) {
  chosen = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* It lasts as long as the page. */
  }
  apply();
}

/** Tells whoever paints by hand, such as the print, that the colours changed. */
export function onTheme(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A colour of styles.css as it is now, for what cannot read CSS variables. */
export const color = (name: 'paper' | 'ink' | 'muted' | 'accent') => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

const system = () => matchMedia('(prefers-color-scheme: dark)');

function apply() {
  document.documentElement.dataset.theme = chosen === 'auto' ? (system().matches ? 'dark' : 'light') : chosen;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color('paper'));
  for (const listener of listeners) listener();
}

export function startTheme() {
  chosen = saved();
  system().addEventListener('change', apply);
  apply();
}
