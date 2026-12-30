// Between the hub on the cable of this computer and the server, over one socket for each device. It decides nothing. When
// one of the two goes away, its shockers are stopped. It has no DOM, and the timers of a hidden tab are late, so none of
// them holds up an order: they only open a socket again. It is the Relay.kt of the Android app.
import { CableClockSchema, CableOrderSchema, CableRadioSchema, CLOSE_DENIED, type CableAnswer, type CableClockQuestion, type Radio } from '@concurrent/core';
import { z } from 'zod';
import { Hub } from './hub';
import type { CableKey } from './keys';

interface CableSocket {
  send(what: CableAnswer | CableClockQuestion): unknown;
  close(): void;
}
export type CableHandlers = { onOpen(): void; onMessage(message: unknown): void; onClose(code: number): void };
export type Server = {
  open(key: CableKey, handlers: CableHandlers): CableSocket;
  /** Whether the server still takes this key. A browser does not say why a socket did not open. */
  takes(key: CableKey): Promise<boolean>;
};

/** A pulse that took this much longer than the quickest message was held back by the network. */
const LATE_MS = 1500;
const FIRST_WAIT_MS = 500;
const LONGEST_WAIT_MS = 10_000;
const COMPARED_MS = 60 * 60_000;

/** A tab may stay open for weeks. What a newer server adds is left out. */
const [PulseSchema, StopSchema] = CableOrderSchema.options;
const MessageSchema = z.union([PulseSchema.strip(), StopSchema.strip(), CableClockSchema.strip(), CableRadioSchema.strip()]);
const NumberedSchema = z.object({ n: z.int() });

export class Relay {
  readonly hub: Hub;
  private keys: readonly CableKey[] = [];
  private readonly links = new Map<string, Link>();

  constructor(
    write: (line: string) => void,
    private readonly server: Server,
    /** The hub came or went, or a socket did. */
    private readonly onChange: () => void,
    /** The server does not take this key any more. */
    private readonly onEnded: (key: CableKey) => void,
    /** Its shocker is called otherwise from now on. */
    private readonly onCalled: (key: CableKey, radio: Radio) => void,
  ) {
    this.hub = new Hub(write, () => this.update());
  }

  /** What this hub has of these keys. */
  get these() {
    return this.keys.filter((key) => this.hub.has(key));
  }
  /** Whether the server reaches every device that this hub has. */
  get connected() {
    const { these } = this;
    return these.length > 0 && these.every(({ id }) => this.links.get(id)?.open);
  }

  /** Whether the server reaches this one. */
  isOpen({ id }: CableKey) {
    return this.links.get(id)?.open === true;
  }

  /** The keys from now on. */
  use(keys: readonly CableKey[]) {
    this.keys = keys;
    this.update();
  }

  /** The network is back, or it is another one, and what was open on the last one is as good as gone. */
  online() {
    for (const link of [...this.links.values()]) link.hurry();
  }

  /** The page or the port closes. */
  close() {
    for (const link of this.links.values()) link.want(false);
    this.links.clear();
    this.hub.quit();
  }

  /** Opens the sockets that should be open and closes the others. A socket is open only while the hub is there, which is how the server knows. */
  private update() {
    for (const [id, link] of [...this.links]) if (!this.keys.some((key) => key.id === id)) this.links.delete(id), link.want(false);
    for (const key of this.keys) {
      let link = this.links.get(key.id);
      if (link) link.key = key;
      else this.links.set(key.id, (link = new Link(key, this.hub, this.server, this.onChange, () => this.onEnded(key), (radio) => this.onCalled(key, radio))));
      link.want(this.hub.ready && this.hub.has(key));
    }
    this.onChange();
  }
}

/** How far the clock on the wall is ahead of the one that counts. It moves when the computer slept or its time was set. */
const drift = () => Date.now() - performance.now();
/** The two clocks do not run equally fast either: this forgives a third of a second in an hour. */
const took = (at: number) => performance.now() * (1 - 1 / 10_000) - at;

/** The socket of one device. */
class Link {
  open = false;
  private wanted = false;
  private socket: CableSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private comparing: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private askedAt = 0;
  /** The clock was asked for again on this socket. */
  private again = false;
  private openedAt = 0;
  private driftThen = 0;
  /** How far `at` was behind the clock of this page in the quickest message. Null until the server says its clock. */
  private quickest: number | null = null;

  constructor(
    public key: CableKey,
    private readonly hub: Hub,
    private readonly server: Server,
    private readonly onChange: () => void,
    private readonly onEnded: () => void,
    private readonly onCalled: (radio: Radio) => void,
  ) {}

  want(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    this.tries = 0;
    if (on) this.begin();
    else this.drop();
  }
  hurry() {
    if (!this.wanted) return;
    this.want(false);
    this.want(true);
  }

  /** What an old socket left behind counts for nothing. */
  private drop() {
    const { socket, open } = this;
    this.socket = null;
    this.open = false;
    clearTimeout(this.retry);
    clearTimeout(this.comparing);
    if (open) this.hub.stop(this.key, () => {});
    socket?.close();
  }

  private begin() {
    this.askedAt = performance.now();
    this.again = false;
    this.driftThen = drift();
    this.quickest = null;
    const mine: CableSocket = this.server.open(this.key, {
      onOpen: () => {
        if (this.socket !== mine) return;
        this.open = true;
        this.openedAt = performance.now();
        this.compareLater();
        this.onChange();
      },
      onMessage: (message) => this.socket === mine && this.obey(message, mine),
      onClose: (code) => this.socket === mine && this.lost(code),
    });
    this.socket = mine;
  }

  private lost(code: number) {
    const never = !this.open;
    if (this.open && performance.now() - this.openedAt > LONGEST_WAIT_MS) this.tries = 0;
    this.drop();
    if (code === CLOSE_DENIED) return this.onEnded();
    if (never) void this.server.takes(this.key).then((taken) => taken || !this.wanted || this.onEnded());
    this.retry = setTimeout(() => this.begin(), Math.min(FIRST_WAIT_MS * 2 ** this.tries++, LONGEST_WAIT_MS));
    this.onChange();
  }

  /** What is forgiven to the two clocks grows with every hour that no order comes. Another socket compares them again. */
  private compareLater() {
    clearTimeout(this.comparing);
    this.comparing = setTimeout(() => this.hurry(), COMPARED_MS);
  }

  private obey(message: unknown, from: CableSocket) {
    const { data: order } = MessageSchema.safeParse(message);
    if (!order) {
      const refused = NumberedSchema.safeParse(message);
      if (refused.success) from.send({ n: refused.data.n, ok: false });
      return;
    }
    // Nothing that came before the computer slept can be told from what comes now.
    const slept = Math.abs(drift() - this.driftThen) > LATE_MS;
    if (order.type === 'clock') {
      if (slept) return this.hurry();
      // The first one is as old as the opening, which takes long on a slow network. If the network held back this one too,
      // nothing can be compared with it.
      if (performance.now() - this.askedAt > LATE_MS) {
        if (this.again) return this.lost(1000);
        this.again = true;
        this.askedAt = performance.now();
        return void from.send({ type: 'clock' });
      }
      this.quickest = took(order.at);
      return;
    }
    if (order.type === 'radio') return this.onCalled({ shocker: order.shocker, model: order.model });
    const { n } = order;
    const answer = (ok: boolean) => from.send({ n, ok });
    if (order.type === 'stop') return this.hub.stop(this.key, answer);
    if (slept) return this.hurry();
    this.compareLater();
    if (this.isLate(order.at)) return void from.send({ n, ok: false, why: 'late' });
    this.hub.pulse(this.key, order, answer);
  }

  /** The network held it back. */
  private isLate(at: number) {
    if (this.quickest === null) return true;
    const now = took(at);
    this.quickest = Math.min(now, this.quickest);
    return now - this.quickest > LATE_MS;
  }
}

