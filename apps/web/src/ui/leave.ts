// Leaving a screen that is done, so that the back button of the phone does not bring it back.
import { useEffect, useRef } from 'preact/hooks';

type Entry = { url: string | null; sameDocument: boolean };
type Entries = { currentEntry: { index: number } | null; entries(): Entry[] };
const whole = (to: string) => new URL(to, location.href).href;

/** How many entries of the history in a row, right before this one, are what `is` says. None where the browser does not tell. */
function before(is: (url: string, entry: Entry) => boolean) {
  const { navigation } = window as { navigation?: Entries };
  const entries = navigation?.entries() ?? [];
  const here = navigation?.currentEntry?.index ?? 0;
  let at = here;
  for (let one = entries[at - 1]; one && is(one.url ?? '', one); one = entries[at - 1]) at--;
  return here - at;
}

/** Whether this screen is still the one that is open. What it saves may take longer than somebody stays. */
export function useHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  return here;
}

/** To the screen above, which is usually the one that this one opened from. */
export function goUp(to: string) {
  if (before((url) => url === whole(to))) history.back();
  else location.replace(to);
}

/** The steps under `base` are over, and `to` takes the place of all of them. It may be the screen that they opened from. */
export function endSteps(base: string, to: string) {
  const first = whole(base);
  // Those from before the Android app opened this page again are in another one, and going there would load it.
  const steps = before((url, { sameDocument }) => sameDocument && (url === first || url.startsWith(first + '/')));
  if (!steps) return goUp(to);
  addEventListener('popstate', () => goUp(to), { once: true });
  history.go(-steps);
}
