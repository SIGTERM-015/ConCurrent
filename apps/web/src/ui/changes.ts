import { useLayoutEffect, useState } from 'preact/hooks';

/** Draws again with every change of something that is not state of the page, such as a hub. An effect would listen too late: one may come before it runs. */
export function useChanges(of: { subscribe(fn: () => void): () => void }) {
  const [, redraw] = useState({});
  useLayoutEffect(() => of.subscribe(() => redraw({})), [of]);
}
