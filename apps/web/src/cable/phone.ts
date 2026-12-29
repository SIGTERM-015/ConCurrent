// The cable of a phone, from the page that the Android app opens to set up a hub: `WifiActivity`. The page is the one that the app
// carries and reaches no network. The app passes on what goes through the port and reads none of it, because it has passwords.
import { z } from 'zod';
import { Hub } from './hub';
import { inPieces } from './pieces';
import type { OwnServer } from './wifi';

/** What the app makes with `addWebMessageListener`, before any script of the page runs. */
export interface ConcurrentCable {
  postMessage(text: string): void;
  onmessage: ((event: { data: string }) => void) | null;
}
declare global {
  interface Window {
    concurrentCable?: ConcurrentCable;
  }
}

/** `data` has one letter for each byte. */
const MessageSchema = z.union([
  z.object({ job: z.object({ domain: z.string(), secret: z.string() }), plugged: z.boolean() }),
  z.object({ plugged: z.boolean() }),
  z.object({ data: z.string() }),
]);
const ASK_MS = 2000;
/** What says nothing for this long is no hub. */
const LOOK_MS = 30_000;

export class PhoneCable {
  /** What the web app wants of the hub. Null until the app says it. */
  job: OwnServer | null = null;
  plugged = false;
  /** Something is plugged in and does not answer. */
  silent = false;
  readonly hub: Hub;
  private readonly listeners = new Set<() => void>();
  private since = 0;
  private looking: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly cable: ConcurrentCable) {
    const write = inPieces((bytes) => this.post({ write: String.fromCharCode(...bytes) }));
    this.hub = new Hub(
      (line) => this.plugged && write(line),
      (info) => {
        if (!info) this.look();
        this.tell();
      },
    );
    cable.onmessage = ({ data }) => {
      const message = MessageSchema.parse(JSON.parse(data));
      if ('data' in message) return this.hub.heard(Uint8Array.from(message.data, (letter) => letter.charCodeAt(0)));
      if ('job' in message) this.job = message.job;
      this.plugged = message.plugged;
      // It may be another one.
      if (this.hub.info) this.hub.lost();
      else this.look();
      this.tell();
    };
    this.post({ hello: true });
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private tell() {
    for (const fn of this.listeners) fn();
  }
  private post(message: object) {
    this.cable.postMessage(JSON.stringify(message));
  }

  /** Asks until it says who it is. */
  private look() {
    this.since = performance.now();
    this.silent = false;
    this.ask();
  }
  private ask() {
    clearTimeout(this.looking);
    if (!this.plugged || this.hub.info) return;
    const silent = performance.now() - this.since >= LOOK_MS;
    if (silent !== this.silent) {
      this.silent = silent;
      this.tell();
    }
    this.hub.ask();
    this.looking = setTimeout(() => this.ask(), ASK_MS);
  }

  /** The hub took its settings, so the web app has to look for it when this page is left. */
  saved() {
    this.post({ saved: true });
  }
  leave() {
    this.post({ leave: true });
  }
}
