import { useState } from 'preact/hooks';
import type { ApiClient } from './client';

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
