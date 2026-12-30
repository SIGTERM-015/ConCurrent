// The page is as old as the moment it was opened, and a tab may stay open for weeks. Here it finds out that the server has a
// newer version, and loads it when nobody loses anything by it. Until then it goes on with its own files: src/sw.js keeps them
// for as long as a tab has the lock with the name of its version.
import { useEffect } from 'preact/hooks';
import { useChanges } from '../ui/changes';
import { storedText } from '../ui/stored';

const HOUR_MS = 3_600_000;
/** Coming back more often than this is not worth another look. */
const AGAIN_MS = 600_000;
/** How long nobody has touched it. Whoever has it in front may be about to, and what was tapped before it was hidden has to get to the server. */
const QUIET_MS = { shown: 60_000, hidden: 10_000 };
const TRY_MS = 5000;

const build = () => document.documentElement.dataset.build;
const reloaded = storedText('concurrent-reloaded', 'sessionStorage');

/** Whether the server has another version than this page. Without an answer, no. */
export async function replaced(): Promise<boolean> {
  try {
    const there = /<html[^>]* data-build="(\w+)"/.exec(await (await fetch('/', { cache: 'no-store' })).text())?.[1];
    return there !== undefined && there !== build();
  } catch {
    return false;
  }
}

/** A new worker takes over as soon as it has all its files, unless the one before is busy, and that may last. The page needs only the files. */
const TAKES_OVER_MS = 2000;
const ready = (worker: ServiceWorker | null | undefined) =>
  new Promise<void>((done) => {
    if (!worker) return done();
    // Asking the server for something at that moment would keep the one before busy.
    worker.addEventListener('statechange', () => (worker.state === 'installed' ? setTimeout(done, TAKES_OVER_MS) : done()));
  });

let going = false;
/** False when it did just now: while a server changes, one part of it may still be the old one. */
export function reload(): boolean {
  if (going) return true;
  if (Date.now() - Number(reloaded.read()) < QUIET_MS.shown) return false;
  going = true;
  reloaded.write(String(Date.now()));
  // The page is still there until the next one comes, and a finger must not begin anything in it.
  document.body.inert = true;
  location.reload();
  return true;
}

class Version {
  /** There is a newer one, and this page could not go to it by itself yet. */
  waiting = false;
  private readonly listeners = new Set<() => void>();
  /** What would be lost with this page. */
  private readonly stays = new Set<object>();
  /** Whether the screen that is open can be loaded again. A page that says nothing cannot. */
  private canGo = () => false;
  /** Opening it counts: whoever just did may be about to touch it. */
  private touched = 0;

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  follow() {
    this.stay();
    addEventListener('pageshow', ({ persisted }) => persisted && this.stay());
    for (const event of ['pointerdown', 'pointerup', 'keydown', 'input']) addEventListener(event, () => void (this.touched = performance.now()), { capture: true, passive: true });
    addEventListener('load', () => {
      let looked = performance.now();
      // A private window may have none, and then the files are the ones of the server.
      const worker = 'serviceWorker' in navigator ? navigator.serviceWorker.register('/sw.js').catch(() => null) : null;
      const look = async (after: number) => {
        if (this.waiting || performance.now() - looked < after) return;
        looked = performance.now();
        const page = await worker;
        await page?.update().catch(() => {});
        await ready(page?.installing);
        await this.compare();
      };
      setInterval(() => void look(0), HOUR_MS);
      document.addEventListener('visibilitychange', () => document.hidden || void look(AGAIN_MS));
      addEventListener('online', () => void look(AGAIN_MS));
    });
    // Also after the first visit, and in a page that is already of the new version.
    navigator.serviceWorker?.addEventListener('controllerchange', () => void this.compare());
  }

  /** A page that the browser keeps for the way back must hold no lock. */
  private stay() {
    void navigator.locks?.request(`concurrent-${build()}`, { mode: 'shared' }, () => new Promise<void>((leave) => addEventListener('pagehide', () => leave(), { once: true })));
  }

  private async compare() {
    if (!(await replaced()) || this.waiting || this.go()) return;
    this.waiting = true;
    const timer = setInterval(() => this.go() && clearInterval(timer), TRY_MS);
    for (const fn of this.listeners) fn();
  }

  private go() {
    const quiet = performance.now() - this.touched > (document.hidden ? QUIET_MS.hidden : QUIET_MS.shown);
    return quiet && navigator.onLine && !this.stays.size && !document.querySelector('dialog[open], .unfold') && this.canGo() && reload();
  }

  open(canGo: () => boolean) {
    this.canGo = canGo;
    return () => void (this.canGo = () => false);
  }
  keep() {
    const one = {};
    this.stays.add(one);
    return () => void this.stays.delete(one);
  }
}
export const version = new Version();

/** For the screen that is open. True when there is a newer version that waits for it. */
export function useNewer(canGo: () => boolean) {
  useChanges(version);
  useEffect(() => version.open(canGo));
  return version.waiting;
}
/** While `is`, there is something here that another page would not have. */
export function useStay(is: boolean) {
  useEffect(() => (is ? version.keep() : undefined), [is]);
}
