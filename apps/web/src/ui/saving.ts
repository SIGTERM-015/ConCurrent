import { useRef, useState } from 'preact/hooks';
import { explain } from '../api/errors';

/** Runs a save once at a time and keeps what went wrong. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** A second tap may come before the button is drawn as busy. */
  const running = useRef(false);
  const run = async (save: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await save();
    } catch (e) {
      setError(explain(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
