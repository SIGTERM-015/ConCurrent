import { DurableObject } from 'cloudflare:workers';
import type { HubView, Radio } from '@concurrent/core';
import type { SendResult } from '@concurrent/drivers';
import { sessionOf, type Env } from './access';
import { isPong, orderBytes, pingBytes, type HubOrder } from './hub-wire';
import { HUB_OFFLINE, NO_ANSWER, tokenOf, type HubCall } from './hubs';

/** A hub that has not read an order by now may still do it, but nobody waits for it. */
const ANSWER_MS = 1500;
/** One that says nothing for this long, with a question open, is gone, whatever TCP says. */
const SILENT_MS = 10_000;
/** A hub looks for its server again after 90 seconds without a ping, so one may get lost. */
const PING_EVERY_MS = 40_000;
/** The first one, when the hub is done with opening the socket. */
const FIRST_PING_MS = 1000;
/** How long it holds that a hub which said something is there. */
const FRESH_MS = 10_000;

/**
 * Kept on the socket, because it goes on while the object sleeps. The hub answers every ping, in order, so counting them says
 * which. `over` is for one that was closed from here, or whose end was told already.
 */
type Line = { hub: string; asked: number; heard: number; heardAt: number; over: boolean };
const lineOf = (ws: WebSocket) => ws.deserializeAttachment() as Line;
type Waiting = { n: number; settle(result: SendResult): void };

/**
 * The socket of a hub with OpenShock that has this server as its own. It passes the orders on and decides nothing: they come
 * from `DeviceSession` alone, and no address leads here but the one that the hub calls.
 */
export class HubSession extends DurableObject<Env> {
  private readonly waiting = new Set<Waiting>();
  private silent: ReturnType<typeof setTimeout> | undefined;

  /** One that is closing is still in the list of the runtime. */
  private get hub() {
    return this.ctx.getWebSockets().find((ws) => ws.readyState === WebSocket.OPEN);
  }

  // What `DeviceSession` and the API ask

  async send(radio: Radio, order: HubOrder): Promise<SendResult> {
    const ws = this.hub;
    return ws ? this.ask(ws, orderBytes(radio, order)) : { ok: false, error: HUB_OFFLINE };
  }
  async online() {
    const ws = this.hub;
    return ws !== undefined && (Date.now() - lineOf(ws).heardAt < FRESH_MS || (await this.ask(ws)).ok);
  }
  async view(): Promise<HubView> {
    const [online, firmware = null] = await Promise.all([this.online(), this.ctx.storage.get<string>('firmware')]);
    return { online, firmware };
  }
  /** Its token is another one now, or the hub was removed. */
  async end() {
    const ws = this.hub;
    if (ws) this.lose(ws, 1008, 'Access ended');
  }

  /**
   * The hub says nothing of an order. But it reads one message after the other and answers a ping at once, so with one behind
   * the order, its answer says that the hub read both.
   */
  private ask(ws: WebSocket, order?: ArrayBuffer): Promise<SendResult> {
    const line = lineOf(ws);
    const n = line.asked + 1;
    ws.serializeAttachment({ ...line, asked: n } satisfies Line);
    this.silent ??= setTimeout(() => this.lose(ws, 1011, 'No answer'), SILENT_MS);
    return new Promise((resolve) => {
      const one: Waiting = {
        n,
        settle: (result) => {
          clearTimeout(timer);
          this.waiting.delete(one);
          resolve(result);
        },
      };
      const timer = setTimeout(() => one.settle({ ok: false, error: NO_ANSWER, unsure: true }), ANSWER_MS);
      this.waiting.add(one);
      try {
        if (order) ws.send(order);
        ws.send(pingBytes(Date.now()));
      } catch {
        this.lose(ws, 1011, 'Broken');
      }
    });
  }

  // The socket

  /** The hub was found by its token. */
  async fetch(req: Request): Promise<Response> {
    const { hub, token, firmware }: HubCall = JSON.parse(req.headers.get('x-hub')!);
    const before = this.hub;
    if (before) this.over(before, 1000, 'Another one opened');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ hub, asked: 0, heard: 0, heardAt: Date.now(), over: false } satisfies Line);
    await Promise.all([this.ctx.storage.put('firmware', firmware), this.ctx.storage.setAlarm(Date.now() + FIRST_PING_MS)]);
    this.ctx.waitUntil(this.opened(pair[1], hub, token));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  /**
   * Its token may have ended while it was being checked, and then nobody closes this socket but itself. Also when nobody can
   * say it now: the hub is back in 20 seconds.
   */
  private async opened(ws: WebSocket, hub: string, token: string) {
    const known = await tokenOf(this.env.DB, hub).catch(() => null);
    if (known === token) await this.tell(hub);
    else this.over(ws, 1008, 'Access ended');
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data === 'string' || ws !== this.hub || !isPong(data)) return;
    const line = lineOf(ws);
    const heard = line.heard + 1;
    ws.serializeAttachment({ ...line, heard, heardAt: Date.now() } satisfies Line);
    clearTimeout(this.silent);
    this.silent = heard < line.asked ? setTimeout(() => this.lose(ws, 1011, 'No answer'), SILENT_MS) : undefined;
    for (const one of [...this.waiting]) if (one.n <= heard) one.settle({ ok: true });
  }
  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    // 1005 and 1006 are only ever reported, never sent.
    this.lose(ws, code === 1005 || code === 1006 || code === 1015 ? 1000 : code, reason);
  }
  async webSocketError(ws: WebSocket) {
    this.lose(ws, 1011, 'Broken');
  }
  async alarm() {
    const ws = this.hub;
    if (!ws) return;
    void this.ask(ws);
    await this.ctx.storage.setAlarm(Date.now() + PING_EVERY_MS);
  }

  /** The socket is over, and whoever has a device on this hub is told. Nothing happens for one that was over already. */
  private lose(ws: WebSocket, code: number, reason: string) {
    if (this.over(ws, code, reason)) this.ctx.waitUntil(this.tell(lineOf(ws).hub));
  }
  private over(ws: WebSocket, code: number, reason: string) {
    const line = lineOf(ws);
    if (line.over) return false;
    ws.serializeAttachment({ ...line, over: true } satisfies Line);
    clearTimeout(this.silent);
    this.silent = undefined;
    // The hub may have played what it went away with.
    for (const { settle } of [...this.waiting]) settle({ ok: false, error: NO_ANSWER, unsure: true });
    try {
      ws.close(code, reason);
    } catch {
      /* Already closed. */
    }
    return true;
  }
  private async tell(hub: string) {
    try {
      const devices = await this.env.DB.prepare('SELECT deviceId FROM device_connections WHERE connectionId=?').bind(hub).all<{ deviceId: string }>();
      const online = this.hub !== undefined;
      await Promise.all(devices.results.map(({ deviceId }) => sessionOf(this.env, deviceId).hubChanged(deviceId, hub, online)));
    } catch (error) {
      console.error('hub', error);
    }
  }
}
