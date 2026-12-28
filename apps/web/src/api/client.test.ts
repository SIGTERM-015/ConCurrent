import type { DeviceView, Grant, LiveFrame } from '@concurrent/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowedModes, ApiError, defaultMode, HttpClient, loadConfig, tokenLifeMs, toDevice } from './client';
import { explain } from './errors';

const grant: Grant = {
  view: true,
  vibrate: true,
  sound: false,
  shock: true,
  maxIntensity: 35,
  maxDuration: 10,
  cooldown: 0,
  games: false,
  webhooks: false,
};
const view: DeviceView = {
  id: 'd1',
  name: 'Collar',
  spaceId: 's1',
  kind: 'pishock',
  grant,
  owner: false,
  ownerName: 'Inés',
  linked: true,
  cable: false,
  shocker: null,
  worn: true, warn: null, told: false, takes: null, paused: false, pausedUntil: null, online: null, lastUse: null,
};
const state = {
  type: 'state' as const,
  simulated: false,
  mode: null,
  requestedLevel: 0,
  acknowledgedLevel: 0,
  lastAckAt: 5,
  stopUnconfirmed: false,
  busy: false,
  warning: false,
};

/** Answers in order and records what was asked. */
function server(...answers: Array<[number, unknown?]>) {
  const calls: Array<{ method: string; url: string; auth: string | null; body: unknown }> = [];
  const fetcher = async (url: string, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? 'GET',
      url,
      auth: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const [status, body] = answers.shift()!;
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { calls, fetcher };
}

afterEach(() => vi.unstubAllGlobals());

describe('HttpClient', () => {
  it('calls the browser fetch unbound, as browsers demand', async () => {
    vi.stubGlobal('fetch', async function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return Response.json([view]);
    });
    const [device] = await new HttpClient(async () => 'jwt').devices();
    expect(device).toMatchObject({ id: 'd1', cap: 35, start: 20 });
  });

  it('sends the token in the header and never in the address', async () => {
    const { calls, fetcher } = server([200, view]);
    await new HttpClient(async () => 'secret-jwt', fetcher).linkDevice('d1', { connectionId: 'c1', remoteId: 'shocker:7' }, true);
    expect(calls).toEqual([
      {
        method: 'PUT',
        url: '/api/v1/devices/d1/link?force=true',
        auth: 'Bearer secret-jwt',
        body: { connectionId: 'c1', remoteId: 'shocker:7' },
      },
    ]);
  });

  it('returns the state after a stop', async () => {
    const { calls, fetcher } = server([200, state]);
    expect(await new HttpClient(async () => 'jwt', fetcher).stop('d1')).toEqual(state);
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/v1/devices/d1/stop' });
  });

  it('keeps the provider reason of an error', async () => {
    const { fetcher } = server([502, { error: 'provider_error', detail: 'PiShock authentication failed (HTTP 401)' }]);
    const error = await new HttpClient(async () => 'jwt', fetcher).shockers('s1', 'c1').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(explain(error)).toBe('PiShock no reconoce el usuario o la clave.');
  });

  it('does not send a command that was waiting for its token when stop is pressed', async () => {
    const { calls, fetcher } = server([200, state]);
    const waiting: Array<(token: string) => void> = [];
    const client = new HttpClient(() => new Promise((resolve) => waiting.push(resolve)), fetcher);
    const command = client.sendCommand('d1', { mode: 'vibrate', intensity: 20, durationMs: 1000 }).catch((e) => e);
    const stop = client.stop('d1');
    for (const resolve of waiting) resolve('jwt');
    expect(explain(await command)).toBe('Se ha parado antes de enviarlo.');
    await stop;
    expect(calls.map((c) => c.url)).toEqual(['/api/v1/devices/d1/stop']);
  });

  it('gives up on a stop whose token never comes, so it can be reported', async () => {
    vi.useFakeTimers();
    const { calls, fetcher } = server();
    const stop = new HttpClient(() => new Promise(() => {}), fetcher).stop('d1').catch((e) => e);
    await vi.advanceTimersByTimeAsync(5000);
    expect(explain(await stop)).toBe('No hay conexión con el servidor. Comprueba tu red.');
    expect(calls).toEqual([]);
    vi.useRealTimers();
  });

  it('refuses a config that does not match the contract', async () => {
    const good = server([200, { clerkPublishableKey: null, version: '1', channel: 'dev' }]);
    expect(await loadConfig(good.fetcher)).toEqual({ clerkPublishableKey: null, version: '1', channel: 'dev' });
    const page = server([200, '<!doctype html>']);
    await expect(loadConfig(page.fetcher)).rejects.toThrow();
  });
});

describe('devices', () => {
  it('gives the owner the whole range and everyone else their cap', () => {
    expect(toDevice({ ...view, owner: true })).toMatchObject({ cap: 100, start: 20 });
    expect(toDevice({ ...view, grant: { ...grant, maxIntensity: 12 } })).toMatchObject({ cap: 12, start: 12 });
  });
  it('counts a cap of 0 as no permission, like the Worker', () => {
    expect(allowedModes({ owner: false, grant: { ...grant, maxIntensity: 0 } })).toEqual([]);
    expect(allowedModes({ owner: false, grant })).toEqual(['vibrate', 'shock']);
  });
  it('never picks Electro by itself', () => {
    expect(defaultMode({ owner: true, grant })).toBe('vibrate');
    expect(defaultMode({ owner: false, grant: { ...grant, vibrate: false } })).toBe(null);
  });
});

describe('live link', () => {
  const jwt = (iat: number, exp: number) => `h.${btoa(JSON.stringify({ iat, exp }))}.s`;
  class FakeSocket {
    static OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 0;
    bufferedAmount = 0;
    sent: unknown[] = [];
    closed: number | undefined;
    onopen?: () => void;
    onmessage?: (e: { data: string }) => void;
    onclose?: (e: { code: number }) => void;
    constructor(
      readonly url: URL,
      readonly protocols: string[],
    ) {
      FakeSocket.all.push(this);
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    send(data: string) {
      this.sent.push(JSON.parse(data));
    }
    close(code: number) {
      this.closed = code;
    }
  }
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { href: 'https://app.test/' });
  });
  afterEach(() => vi.useRealTimers());

  async function open(tokens: string[]) {
    const frames: LiveFrame[] = [];
    const closes: number[] = [];
    let i = 0;
    const token = async () => tokens[Math.min(i++, tokens.length - 1)]!;
    const link = new HttpClient(token).live('d1', { onFrame: (f) => frames.push(f), onClose: (c) => closes.push(c) });
    await vi.advanceTimersByTimeAsync(0);
    const socket = FakeSocket.all[0]!;
    return { link, socket, frames, closes };
  }

  it('offers the token as a subprotocol, not in the address', async () => {
    const { socket } = await open([jwt(0, 60)]);
    expect(socket.url.href).toBe('wss://app.test/api/v1/devices/d1/live');
    expect(socket.protocols).toEqual(['concurrent.v1', `bearer.${jwt(0, 60)}`]);
  });

  it('sends a fresh token at two thirds of the life of the current one', async () => {
    const { socket } = await open([jwt(0, 60), jwt(40, 100), jwt(80, 140)]);
    socket.open();
    await vi.advanceTimersByTimeAsync(39_000);
    expect(socket.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(socket.sent).toEqual([{ type: 'auth', token: jwt(40, 100) }]);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(socket.sent).toEqual([
      { type: 'auth', token: jwt(40, 100) },
      { type: 'auth', token: jwt(80, 140) },
    ]);
  });

  it('never queues: a hold before the link is open is refused, not sent late', async () => {
    const { link, socket } = await open([jwt(0, 60)]);
    expect(link.send({ type: 'hold', level: 20, mode: 'vibrate' })).toBe(false);
    socket.open();
    expect(socket.sent).toEqual([]);
  });

  it('drops holds on a clogged link but still sends the release', async () => {
    const { link, socket } = await open([jwt(0, 60)]);
    socket.open();
    socket.bufferedAmount = 500;
    expect(link.send({ type: 'hold', level: 20, mode: 'vibrate' })).toBe(false);
    expect(link.send({ type: 'release' })).toBe(true);
    expect(socket.sent).toEqual([{ type: 'release' }]);
  });

  it('passes error frames on and ignores what is not in the contract', async () => {
    const { socket, frames, closes } = await open([jwt(0, 60)]);
    socket.open();
    socket.onmessage?.({ data: '{"type":"error","error":"busy"}' });
    socket.onmessage?.({ data: '{"type":"state"}' });
    socket.onmessage?.({ data: 'nope' });
    socket.onclose?.({ code: 4401 });
    expect(frames).toEqual([{ type: 'error', error: 'busy' }]);
    expect(closes).toEqual([4401]);
  });

  it('measures a token by its own dates', () => {
    expect(tokenLifeMs(jwt(1000, 1060))).toBe(60_000);
    expect(tokenLifeMs('nope')).toBe(null);
  });
});
