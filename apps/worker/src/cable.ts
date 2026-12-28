import type { CableAnswer, CableOrder, DriverCommand, DriverResult } from '@concurrent/core';
import { NUDGE_MS, SILENCE_MS, timingFor } from '@concurrent/drivers';
import type { LinkedDriver } from './connections';

/** The tag of the sockets of phones that have a hub on their cable. */
export const CABLE = 'cable';
export const NOT_CONNECTED = 'The cable phone is not connected';
/** A phone that has not answered by now is not there, whatever TCP says. */
const ANSWER_MS = 1500;

/** Kept on the socket, because it goes on while the session sleeps. `n` is the last order, and `heardAt` when it went. */
export type Phone = { device: string; link: string; n: number; heardAt: number };
export const phoneOn = (ws: WebSocket) => ws.deserializeAttachment() as Phone;

/** The hub on the USB cable of a phone of its owner. The phone takes orders and answers each. It decides nothing. */
export class Cable implements LinkedDriver {
  readonly kind = 'pishock';
  readonly timing = timingFor('pishock');
  /** The orders without an answer yet. */
  readonly #waiting = new Map<number, (result: DriverResult) => void>();
  /** When the last order went to a phone that is gone. The next phone goes on from there. */
  heardAt = 0;

  /** `link` is the key of the phone. `lost` closes a socket that does not answer. */
  constructor(readonly link: string, private readonly ctx: DurableObjectState, private readonly lost: (phone: WebSocket) => void) {}

  /** The open socket of the phone. One that is closing is still in the list. */
  get phone() {
    return this.ctx.getWebSockets(CABLE).find((ws) => ws.readyState === WebSocket.OPEN && phoneOn(ws).link === this.link);
  }

  /** Waits for no other order, so a stop leaves at once. */
  #ask(order: (n: number) => CableOrder): Promise<DriverResult> {
    const { phone } = this;
    if (!phone) return Promise.resolve({ ok: false, error: NOT_CONNECTED });
    const kept = phoneOn(phone);
    const n = kept.n + 1;
    phone.serializeAttachment({ ...kept, n, heardAt: Date.now() } satisfies Phone);
    return new Promise((resolve) => {
      const late = setTimeout(() => this.lost(phone), ANSWER_MS);
      this.#waiting.set(n, (result) => {
        clearTimeout(late);
        this.#waiting.delete(n);
        resolve(result);
      });
      try {
        phone.send(JSON.stringify(order(n)));
      } catch {
        this.lost(phone);
      }
    });
  }
  send({ mode, intensity, durationMs }: DriverCommand) {
    return this.#ask((n) => ({ type: 'pulse', n, mode, intensity, ms: durationMs, at: Date.now() }));
  }
  stop() {
    return this.#ask((n) => ({ type: 'stop', n }));
  }
  answer({ n, ok }: CableAnswer) {
    this.#waiting.get(n)?.(ok ? { ok } : { ok, error: 'The hub did not take the order' });
  }
  /** The socket is over, and no answer comes any more. */
  drop(phone?: WebSocket) {
    if (phone) this.heardAt = Math.max(this.heardAt, phoneOn(phone).heardAt);
    for (const settle of [...this.#waiting.values()]) settle({ ok: false, error: 'The cable phone did not answer' });
  }

  /** It is the phone that opens the way. */
  warm() {}
  /** As the PiShock driver does. */
  keepAwake() {
    const { phone } = this;
    if (phone && Date.now() - phoneOn(phone).heardAt >= SILENCE_MS) void this.send({ mode: 'vibrate', intensity: 0, durationMs: NUDGE_MS });
  }
  async status() {
    return { online: this.phone !== undefined };
  }
}
