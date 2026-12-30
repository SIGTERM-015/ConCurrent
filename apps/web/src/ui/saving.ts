import { useRef, useState } from 'preact/hooks';
import { explain } from '../api/errors';

/**
 * Runs a save once at a time and keeps what went wrong. A save that answers true leads to another screen, and the button stays busy
 * until that one is there.
 */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** A second tap may come before the button is drawn as busy. */
  const running = useRef<Promise<void> | null>(null);
  const go = async (save: () => Promise<boolean | void>) => {
    setBusy(true);
    setError('');
    try {
      if (await save()) return;
    } catch (e) {
      setError(explain(e));
    }
    running.current = null;
    setBusy(false);
  };
  /** Answers once it is over. While one is running, that is the one. */
  const run = (save: () => Promise<boolean | void>) => (running.current ??= go(save));
  return { busy, error, setError, run, running };
}
