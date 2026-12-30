import { CABLE_TIMING, NOT_TAKEN, type CableAnswer, type CableOrder, type DriverCommand, type DriverKind } from '@concurrent/core';
import { NUDGE_MS, SILENCE_MS, type SendResult } from '@concurrent/drivers';
import type { Lane } from './connections';

/** The tag of the sockets of phones and computers that have a hub on their cable. */
export const CABLE = 'cable';
export const NOT_CONNECTED = 'The cable phone is not connected';
/** A phone that has not answered by now is not there, whatever TCP says. */
const ANSWER_MS = 1500;
/** A phone whose hub is gone says no and closes its socket. One that is still there by now said no for another reason. */
const GONE_MS = 150;
/** An order without a result yet. */
type Waiting = { stop: boolean; refused: boolean; timer: ReturnType<typeof setTimeout>; settle(result: SendResult): void };

/**
 * Kept on the socket, because it goes on while the session sleeps. `link` is the key it opened with, `turn` grows with every
 * socket of the device, `n` is the last order, and `heardAt` when the shocker last heard one over any cable.
 */
export type Phone = { device: string; link: string; kind: DriverKind; turn: number; n: number; heardAt: number };
export const phoneOn = (ws: WebSocket) => ws.deserializeAttachment() as Phone;

/** The phones and computers that can have the hub of one device on their cable. */
export class Cables {
  readonly #known = new Map<string, Cable>();
  /** Those of the device when they were last read. */
  keys: string[] = [];
  /** When the last order went to one that is gone. */
  #heardAt = 0;

  /** `lost` closes a socket that does not answer. */
  constructor(private readonly ctx: DurableObjectState, readonly lost: (phone: WebSocket) => void) {}

  of(link: string, kind: DriverKind) {
    const cable = this.#known.get(link) ?? new Cable(link, kind, this);
    this.#known.set(link, cable);
    return cable;
  }
  /** The one that counts: its socket opened last. When none is open, one that says so. Undefined when none is set up. */
  latest(kind: DriverKind): Cable | undefined {
    return this.keys.map((link) => this.of(link, kind)).reduce<Cable | undefined>((a, b) => (a && a.turn >= b.turn ? a : b), undefined);
  }
  /** The open sockets. One that is closing is still in the list of the runtime. */
  get phones() {
    return this.ctx.getWebSockets(CABLE).filter((ws) => ws.readyState === WebSocket.OPEN);
  }
  get heardAt() {
    return Math.max(this.#heardAt, ...this.phones.map((ws) => phoneOn(ws).heardAt));
  }
  /** What a new socket begins with. It brings no nudge with it. */
  next() {
    return { turn: 1 + Math.max(0, ...this.phones.map((ws) => phoneOn(ws).turn)), n: 0, heardAt: this.heardAt };
  }
  forget(phone: WebSocket) {
    this.#heardAt = Math.max(this.#heardAt, phoneOn(phone).heardAt);
  }
}

/** The hub on the USB cable of a phone or a computer of its owner, which takes orders and answers each. It decides nothing. */
export class Cable implements Lane {
  readonly way = 'usb';
  readonly timing;
  /** As the PiShock driver does. Hubs with OpenShock do it by themselves. */
  readonly keepAwake?: () => void;
  readonly #waiting = new Map<number, Waiting>();

  /** `link` is the key of the phone. */
  constructor(readonly link: string, readonly kind: DriverKind, private readonly all: Cables) {
    this.timing = CABLE_TIMING[kind];
    if (kind === 'pishock')
      this.keepAwake = () => {
        if (this.phone && Date.now() - all.heardAt >= SILENCE_MS) void this.send({ mode: 'vibrate', intensity: 0, durationMs: NUDGE_MS });
      };
  }

  get phone() {
    return this.all.phones.find((ws) => phoneOn(ws).link === this.link);
  }
  /** 0 without a socket. */
  get turn() {
    const { phone } = this;
    return phone ? phoneOn(phone).turn : 0;
  }
  get down() {
    return this.phone ? null : { error: 'send_failed', detail: NOT_CONNECTED };
  }

  /** Waits for no other order, so a stop leaves at once. */
  #ask(order: (n: number) => CableOrder): Promise<SendResult> {
    const { phone } = this;
    if (!phone) return Promise.resolve({ ok: false, error: NOT_CONNECTED });
    const kept = phoneOn(phone);
    const n = kept.n + 1;
    phone.serializeAttachment({ ...kept, n, heardAt: Date.now() } satisfies Phone);
    return new Promise((resolve) => {
      const what = order(n);
      const waiting: Waiting = {
        stop: what.type === 'stop',
        refused: false,
        timer: setTimeout(() => this.all.lost(phone), ANSWER_MS),
        settle: (result) => {
          clearTimeout(waiting.timer);
          this.#waiting.delete(n);
          resolve(result);
        },
      };
      this.#waiting.set(n, waiting);
      try {
        phone.send(JSON.stringify(what));
      } catch {
        this.all.lost(phone);
      }
    });
  }
  send({ mode, intensity, durationMs }: DriverCommand) {
    return this.#ask((n) => ({ type: 'pulse', n, mode, intensity, ms: durationMs, at: Date.now() }));
  }
  stop() {
    return this.#ask((n) => ({ type: 'stop', n }));
  }
  answer(said: CableAnswer) {
    const order = this.#waiting.get(said.n);
    if (!order || order.refused) return;
    const { ok } = said;
    if (ok) return order.settle({ ok });
    // Nobody refused one that came too late, and nobody felt it.
    if (order.stop || said.why === 'late') return order.settle({ ok, error: NOT_TAKEN });
    // Somebody pressed Stop on that phone, or its hub does not want it.
    order.refused = true;
    clearTimeout(order.timer);
    order.timer = setTimeout(() => order.settle({ ok, error: NOT_TAKEN, refused: true }), GONE_MS);
  }
  /** The socket is over, and no answer comes any more. */
  drop(phone?: WebSocket) {
    if (phone) this.all.forget(phone);
    // The hub may have played what it went away with.
    for (const { refused, settle } of [...this.#waiting.values()]) settle({ ok: false, error: refused ? NOT_TAKEN : 'The cable phone did not answer', unsure: true });
  }

  /** It is the phone that opens the way. */
  warm() {}
  async status() {
    return { online: this.phone !== undefined };
  }
}
