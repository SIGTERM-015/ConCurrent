// How a line gets to a hub, whatever the port. The hub reads every 20 ms and has room for this many bytes until then. A longer
// line goes in pieces, and the rest would get lost.
const ROOM = 256;
const PIECE = 96;
const PIECE_MS = 30;

/** Writes lines to a port, one after the other. What comes after a long one waits for it. */
export function inPieces(put: (bytes: Uint8Array) => Promise<void> | void) {
  let long: Promise<void> | null = null;
  const send = async (bytes: Uint8Array, after: Promise<void> | null) => {
    await after;
    for (let at = 0; at < bytes.length; at += PIECE) {
      await new Promise((next) => setTimeout(next, PIECE_MS));
      await put(bytes.slice(at, at + PIECE));
    }
  };
  return (line: string) => {
    const bytes = new TextEncoder().encode(line + '\n');
    // At once, because the page may be going away.
    if (!long && bytes.length <= ROOM) return void put(bytes);
    const mine = send(bytes, long);
    long = mine;
    void mine.then(() => long === mine && (long = null));
  };
}
