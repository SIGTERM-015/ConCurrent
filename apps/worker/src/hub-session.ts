import { DurableObject } from 'cloudflare:workers';
import { HUB_TIMING, type HubView, type Radio } from '@concurrent/core';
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
/** Until its devices are told again that it came or went, when the database failed. */
const TELL_AGAIN_MS = 2000;

/**
 * Kept on the socket, because it goes on while the object sleeps. The hub answers every ping, in order, so counting them says
 * which. `token` is the hash of the one that it opened with. `over` is for one that was closed from here, or whose end was told already.
 */
type Line = { hub: string; token: string; asked: number; heard: number; heardAt: number; over: boolean };
const lineOf = (ws: WebSocket) => ws.deserializeAttachment() as Line;
/** `stop` is for a pulse: what goes behind it when nobody knows whether the hub read it. */
type Waiting = { n: number; stop?: ArrayBuffer; settle(result: SendResult): void };

/**
 * The socket of a hub with OpenShock that has this server as its own. It passes the orders on and decides nothing: they come
 * from `DeviceSession` alone, and no address leads here but the one that the hub calls.
 */
export class HubSession extends DurableObject<Env> {
  private readonly waiting = new Set<Waiting>();
  private silent: ReturnType<typeof setTimeout> | undefined;
  /**
   * The last ping whose answer was late, while there was always one missing since then: when that was, and when the first one of
   * those that came one soon after the other was.
   */
  private late: { n: number; at: number; since: number } | null = null;
  /** How many times its token ended, for a socket that is being opened meanwhile. */
  private ended = 0;

  /** One that is closing is still in the list of the runtime. */
  private get hub() {
    return this.ctx.getWebSockets().find((ws) => ws.readyState === WebSocket.OPEN && !lineOf(ws).over);
  }

  // What `DeviceSession` and the API ask

  async send(radio: Radio, order: HubOrder): Promise<SendResult> {
    const ws = this.hub;
    if (!ws) return { ok: false, error: HUB_OFFLINE };
    const stops = order.mode === 'stop';
    // What the network holds back now comes late, maybe when somebody let go already. Until that answer is here it only gets stops.
    if (!stops && this.late && this.late.n > lineOf(ws).heard) return { ok: false, error: NO_ANSWER };
    return this.ask(ws, orderBytes(radio, order), stops ? undefined : orderBytes(radio, { mode: 'stop', intensity: 0, ms: HUB_TIMING.minMs }));
  }
  async online() {
    const ws = this.hub;
    return ws !== undefined && (Date.now() - lineOf(ws).heardAt < FRESH_MS || (await this.ask(ws)).ok);
  }
  async view(): Promise<Omit<HubView, 'pending'>> {
    const [online, firmware = null] = await Promise.all([this.online(), this.ctx.storage.get<string>('firmware')]);
    return { online, firmware };
  }
  /** Its token is another one now, or the hub was removed. Nothing is kept of it. */
  async end() {
    this.ended++;
    const ws = this.hub;
    if (ws) this.lose(ws, 1008, 'Access ended');
    await Promise.all([this.ctx.storage.deleteAlarm(), this.ctx.storage.deleteAll()]);
  }

  /**
   * The hub says nothing of an order. But it reads one message after the other and answers a ping at once, so with one behind
   * the order, its answer says that the hub read both.
   */
  private ask(ws: WebSocket, order?: ArrayBuffer, stop?: ArrayBuffer): Promise<SendResult> {
    const line = lineOf(ws);
    const n = line.asked + 1;
    ws.serializeAttachment({ ...line, asked: n } satisfies Line);
    this.silent ??= setTimeout(() => this.lose(ws, 1011, 'No answer'), SILENT_MS);
    return new Promise((resolve) => {
      const one: Waiting = {
        n,
        stop,
        settle: (result) => {
          clearTimeout(timer);
          this.waiting.delete(one);
          resolve(result);
        },
      };
      const timer = setTimeout(() => {
        this.giveUp(ws, one);
        const at = Date.now();
        const since = this.late && at - this.late.at < SILENT_MS ? this.late.since : at;
        this.late = { n, at, since };
        // They go on being late and it never caught up: one is lost for good, and the count is wrong until there is another socket.
        if (at - since >= SILENT_MS) this.lose(ws, 1011, 'No answer');
      }, ANSWER_MS);
      this.waiting.add(one);
      try {
        if (order) ws.send(order);
        ws.send(pingBytes(Date.now()));
      } catch {
        this.lose(ws, 1011, 'Broken');
      }
    });
  }

  /**
   * The network may still bring a pulse that nobody waits for any more, when something else plays or nothing does. Whatever
   * comes next in this socket goes behind its stop.
   */
  private giveUp(ws: WebSocket, { stop, settle }: Waiting) {
    try {
      if (stop) ws.send(stop);
    } catch {
      /* Already closed. */
    }
    settle({ ok: false, error: NO_ANSWER, unsure: true });
  }

  // The socket

  /** The hub was found by its token, which may have ended since then. The socket before stays until this one is good. */
  async fetch(req: Request): Promise<Response> {
    const { hub, token, firmware }: HubCall = JSON.parse(req.headers.get('x-hub')!);
    const { ended } = this;
    const now = await tokenOf(this.env.DB, hub).catch(() => undefined);
    if (now === undefined) return Response.json({ error: 'state_unavailable' }, { status: 429 });
    if (now !== token || ended !== this.ended) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const before = this.hub;
    if (before) this.over(before, 1000, 'Another one opened');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ hub, token, asked: 0, heard: 0, heardAt: Date.now(), over: false } satisfies Line);
    await Promise.all([this.ctx.storage.put('firmware', firmware), this.ctx.storage.setAlarm(Date.now() + FIRST_PING_MS)]);
    this.ctx.waitUntil(this.tell(hub));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data === 'string' || ws !== this.hub || !isPong(data)) return;
    const line = lineOf(ws);
    // One that nobody asked for would confirm an order that is still to come.
    if (line.heard === line.asked) return;
    const heard = line.heard + 1;
    ws.serializeAttachment({ ...line, heard, heardAt: Date.now() } satisfies Line);
    const all = heard === line.asked;
    if (all) this.late = null;
    clearTimeout(this.silent);
    this.silent = all ? undefined : setTimeout(() => this.lose(ws, 1011, 'No answer'), SILENT_MS);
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
    if (ws) {
      void this.ask(ws);
      await this.ctx.storage.setAlarm(Date.now() + PING_EVERY_MS);
      // Whoever ended its token may not have got to say so here.
      const { hub, token } = lineOf(ws);
      const now = await tokenOf(this.env.DB, hub).catch(() => token);
      if (now !== token && ws === this.hub) return this.end();
    }
    const untold = await this.ctx.storage.get<string>('untold');
    // It sets a sooner alarm when it fails again.
    if (untold) await this.tell(untold);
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
    this.late = null;
    // The hub may have played what it went away with.
    for (const one of [...this.waiting]) this.giveUp(ws, one);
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
      await this.ctx.storage.delete('untold');
    } catch (error) {
      console.error('hub', error);
      // One of them may have a stop that waits for the hub.
      await Promise.all([this.ctx.storage.put('untold', hub), this.ctx.storage.setAlarm(Date.now() + TELL_AGAIN_MS)]);
    }
  }
}
