import type { FetchLike } from '@concurrent/core';

/** For a whole request, its answer included. The address may be one that somebody typed, and whoever is there may never end. */
const LIMIT_MS = 3000;
/** More than any list of shockers. */
const MAX_ANSWER = 256 * 1024;

/** The body of an answer, or null when it is longer than `maxBytes`. Rejects when `signal` ends it. No more of it is read then. */
export async function readText(response: Response, maxBytes: number, signal: AbortSignal): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  // A signal may only end the wait for the headers. This also ends a body that never does.
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
  }
}

/**
 * `fetch` for an address that somebody typed. It follows no redirect, which could lead anywhere with the credentials, reads no
 * more than a list of shockers can have, and is over after `LIMIT_MS`, or when `limit` ends, whatever the other side does.
 */
export const guarded =
  (fetch: FetchLike, limit?: AbortSignal): FetchLike =>
  async (input, init) => {
    const signal = limit ?? AbortSignal.timeout(LIMIT_MS);
    const response = await fetch(input, { ...init, redirect: 'manual', signal });
    const { status } = response;
    if (response.ok && init?.method === 'GET') return new Response((await readText(response, MAX_ANSWER, signal)) || null, { status });
    // Nobody reads this one, and it would hold its connection for as long as the other side wants.
    void response.body?.cancel().catch(() => undefined);
    return new Response(null, { status });
  };
