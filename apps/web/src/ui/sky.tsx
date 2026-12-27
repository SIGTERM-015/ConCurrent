// The sky in the header of a nightly. There are two, and the second one is for who finds it: pull the moon down behind
// the clouds. Doing it again brings the first one back, and from then on the account lets them choose too. The icon of
// the app goes with it.
import { useRef } from 'preact/hooks';
import { inNightlyApp } from '../control/notice';

const KEY = 'concurrent-sky';
export const SKIES = ['dusk', 'aurora'] as const;
export type Sky = (typeof SKIES)[number];

/** The Worker says so in the page: apps/worker/src/page.ts. */
export const isNightly = () => document.documentElement.dataset.channel === 'nightly';
export const iconOf = (sky: Sky) => (sky === 'aurora' ? '/nightly/aurora/icon.svg' : '/nightly/icon.svg');

/** Null until they find the second one. */
export function sky(): Sky | null {
  try {
    const saved = localStorage.getItem(KEY);
    return SKIES.find((s) => s === saved) ?? null;
  } catch {
    return null;
  }
}

function apply(next: Sky) {
  document.documentElement.dataset.sky = next;
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"], link[rel="icon"], link[rel="apple-touch-icon"]'))
    link.setAttribute('href', link.getAttribute('href')!.replace(/^\/nightly\/(aurora\/)?/, next === 'aurora' ? '/nightly/aurora/' : '/nightly/'));
}

export function setSky(next: Sky) {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* It lasts as long as the page. */
  }
  apply(next);
  // The app changes its icon and shows nothing: IconActivity.
  if (inNightlyApp()) location.href = `intent://icon/${next}#Intent;scheme=concurrent;package=app.concurrent.android.nightly;end`;
}

/** Before the first paint. */
export function startSky() {
  if (isNightly()) apply(sky() ?? 'dusk');
}

/** How far down, in pixels, the moon is behind the clouds. As in styles.css. */
const DOWN = 44;

export function SkyBanner({ onFound }: { onFound: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<number | null>(null);
  if (!isNightly()) return null;
  const pull = (e: PointerEvent) => Math.min(1, Math.max(0, (e.clientY - from.current!) / DOWN));
  const move = (down: number) => box.current!.style.setProperty('--set', String(down));
  const letGo = () => {
    from.current = null;
    box.current!.classList.remove('held');
    move(0);
  };
  return (
    <div class="sky" aria-hidden="true" ref={box}>
      <div class="dusk">
        <div class="air" />
        <div
          class="moon"
          // Otherwise the browser takes the pull for a scroll that goes on by itself, and the next tap only stops it.
          onTouchStart={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            from.current = e.clientY;
            box.current!.classList.add('held');
          }}
          onPointerMove={(e) => from.current !== null && move(pull(e))}
          onPointerUp={(e) => {
            if (from.current === null) return;
            const set = pull(e) > 0.85;
            letGo();
            if (!set) return;
            const found = sky() === null;
            setSky(sky() === 'aurora' ? 'dusk' : 'aurora');
            if (found) onFound();
          }}
          onPointerCancel={letGo}
        />
        <div class="clouds" />
      </div>
      <div class="aurora" />
    </div>
  );
}
