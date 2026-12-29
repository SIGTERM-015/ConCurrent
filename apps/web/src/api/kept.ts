import { useRef, useState } from 'preact/hooks';
import type { ApiClient } from './client';
import { explain } from './errors';

const all = new WeakMap<ApiClient, Map<string, unknown>>();

/**
 * What a screen last read under this key, and how to replace it. It outlives the screen, so opening one again shows
 * it at once while it is read anew. A client is of one person, and so is what is kept with it.
 */
export function useKept<T>(api: ApiClient, key: string): [T | null, (value: T | null) => void] {
  const [, redraw] = useState({});
  if (!all.has(api)) all.set(api, new Map());
  const kept = all.get(api)!;
  return [
    (kept.get(key) as T | undefined) ?? null,
    (value) => {
      kept.set(key, value);
      redraw({});
    },
  ];
}

/** The same, for what somebody acts on: a slow answer never undoes a newer one, and one that failed says so. `put` shows what is known without reading it. */
export function useRead<T>(api: ApiClient, key: string, ask: () => Promise<T>) {
  const [read, setRead] = useKept<T>(api, key);
  /** Whether it was read in this visit. What is kept from another shows, but it may be old. */
  const [current, setCurrent] = useState(false);
  /** Why the last one failed. What was read before stays, for whoever is in the middle of something with it. */
  const [error, setError] = useState('');
  const turns = useRef(0);
  /** As it is at this moment, for whoever is about to change it. */
  const fresh = async () => {
    const turn = ++turns.current;
    const next = await ask();
    if (turn === turns.current) {
      setRead(next);
      setCurrent(true);
      setError('');
    }
    return next;
  };
  const load = async () => {
    const mine = fresh();
    const turn = turns.current;
    await mine.catch((e) => turn === turns.current && setError(explain(e)));
  };
  return { read, current, error, fresh, load, put: setRead };
}
