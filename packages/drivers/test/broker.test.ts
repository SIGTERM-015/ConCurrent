import { afterEach, expect, it, vi } from 'vitest';
import type { Account, DriverCommand } from '@concurrent/core';
import { createDriver, timingFor } from '../src/index.ts';
import { createFakeServer, jsonResponse } from './fake-server.ts';

const account: Account = { kind: 'pishock', username: 'ada lee', apiKey: 'pi-secret-key' };
const owned = { HubId: 7, ShockerId: 1001, Name: 'Collar', IsV3: true, MaxIntensity: 80, MaxDuration: 15 };
const shared = { ClientId: 8, Id: 55, ShareCode: 'AB12', Name: 'Banda', IsV3: true, Paused: false, SharePaused: false, Locked: false, CanShock: false };
const vibrate = (intensity: number): DriverCommand => ({ mode: 'vibrate', intensity, durationMs: 1000 });

/** PiShock over HTTP plus its broker. `answer` decides what the broker says to each command, or nothing. */
function world(answer: (body: { m: string }) => object | null = () => ({ IsError: false, Message: 'Publish successful.' }), status: (body: { Intensity: number }) => number = () => 204) {
  const published: { Target: string; Body: Record<string, unknown> }[] = [];
  const sockets: EventTarget[] = [];
  const urls: string[] = [];
  const server = createFakeServer((req) => {
    if (req.url.startsWith('https://broker.')) {
      urls.push(req.url);
      const socket = Object.assign(new EventTarget(), {
        accept() {},
        close() {},
        send(text: string) {
          const message = JSON.parse(text);
          const command = message.PublishCommands?.[0];
          if (command) published.push(command);
          const data = command ? answer(command.Body) : { IsError: false, Message: 'PONG' };
          if (data) queueMicrotask(() => socket.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(data) })));
        },
      });
      sockets.push(socket);
      return { webSocket: socket } as unknown as Response;
    }
    if (req.url.endsWith('/Account')) return jsonResponse({ UserId: 5 });
    if (req.url.endsWith('/Shockers')) return jsonResponse([owned]);
    if (req.url.endsWith('/GetShared')) return jsonResponse([shared]);
    return new Response(null, { status: status(req.body as { Intensity: number }) });
  });
  const posts = () => server.requests.filter((r) => r.method === 'POST').map((r) => r.body as Record<string, unknown>);
  /** A driver whose first command went over HTTP and that has found the broker since. */
  async function ready(remoteId = 'shocker:1001') {
    const driver = createDriver(account, remoteId, server);
    await driver.send(vibrate(1));
    await vi.waitFor(() => expect(driver.timing).toEqual(timingFor('pishock')));
    server.requests.length = 0;
    return driver;
  }
  return { server, ready, published, posts, urls, drop: () => sockets.at(-1)?.dispatchEvent(new Event('close')) };
}
afterEach(() => vi.useRealTimers());

it('replaces the running command on the channel of the hub', async () => {
  const w = world();
  const driver = await w.ready();
  expect(await driver.send(vibrate(20))).toEqual({ ok: true });
  expect(w.published).toEqual([
    { Target: 'c7-ops', Body: { id: 1001, m: 'v', i: 20, d: 1000, r: true, l: { u: 5, ty: 'api', w: false, h: false, o: 'ConCurrent' } } },
  ]);
  expect(w.posts()).toEqual([]);
  expect(w.urls).toEqual(['https://broker.pishock.com/v2?Username=ada+lee&ApiKey=pi-secret-key']);
});

it('uses the channel of the share for a shared shocker', async () => {
  const w = world();
  await (await w.ready('share:AB12')).send(vibrate(20));
  expect(w.published[0]).toMatchObject({ Target: 'c8-sops-AB12', Body: { id: 55, l: { ty: 'sc' } } });
});

it('stops with the end command, and over HTTP too when the broker refuses it', async () => {
  const w = world();
  expect(await (await w.ready()).stop()).toEqual({ ok: true });
  expect(w.published[0]).toMatchObject({ Target: 'c7-ops', Body: { m: 'e', d: 0, r: true } });
  expect(w.posts()).toEqual([]);

  const refusing = world(() => ({ IsError: true, Message: 'pi-secret-key' }));
  expect(await (await refusing.ready()).stop()).toEqual({ ok: true });
  expect(refusing.posts()).toMatchObject([{ Operation: 1, Intensity: 0, Duration: 16 }]);
});

it.each([
  ['answers an error', () => ({ IsError: true, Message: 'pi-secret-key' })],
  ['does not answer', () => null],
])('sends the same command over HTTP when the broker %s', async (_, answer) => {
  const w = world(answer);
  const driver = await w.ready();
  expect(await driver.send(vibrate(20))).toEqual({ ok: true });
  expect(w.posts()).toMatchObject([{ Operation: 1, Intensity: 20, Duration: 1000 }]);
  expect(driver.timing.changeMs).toBeGreaterThan(timingFor('pishock').changeMs);
});

it('says that a command may have been felt when the broker got it and HTTP refused it', async () => {
  const w = world(() => null, (body) => (body.Intensity === 20 ? 412 : 204));
  const driver = await w.ready();
  expect(await driver.send(vibrate(20))).toEqual({ ok: false, error: 'PiShock intensity is above the limit set in PiShock (HTTP 412)', unsure: true, refused: true });
});

it('sends nothing over HTTP for a command that a stop overtook', async () => {
  const w = world(() => null);
  const driver = await w.ready();
  const sending = driver.send(vibrate(20));
  await driver.stop();
  expect(await sending).toEqual({ ok: false, error: 'PiShock was told to stop' });
  expect(w.posts()).toMatchObject([{ Intensity: 0 }]);
});

it('goes back to HTTP as soon as the connection drops', async () => {
  const w = world();
  const driver = await w.ready();
  w.drop();
  await driver.send(vibrate(20));
  expect(w.published).toEqual([]);
  expect(w.posts()).toHaveLength(1);
});

it('leaves to HTTP what PiShock does not allow, because the broker would not say', async () => {
  const w = world();
  await (await w.ready()).send(vibrate(81));
  await (await w.ready('share:AB12')).send({ mode: 'shock', intensity: 5, durationMs: 1000 });
  expect(w.published).toEqual([]);
  expect(w.posts()).toHaveLength(1);
});

it('gets ready before the first command, and stays ready while it is asked to', async () => {
  vi.useFakeTimers();
  const w = world();
  const driver = createDriver(account, 'shocker:1001', w.server);
  driver.warm();
  for (let s = 0; s < 120; s += 20) {
    await vi.advanceTimersByTimeAsync(20_000);
    driver.warm();
  }
  expect(await driver.send(vibrate(20))).toEqual({ ok: true });
  expect(w.published).toHaveLength(1);
  expect(w.posts()).toEqual([]);
  expect(w.urls).toHaveLength(1);
});

it('speaks to a quiet shocker once a minute, with nothing to feel and without replacing anything', async () => {
  vi.useFakeTimers();
  const w = world();
  const driver = createDriver(account, 'shocker:1001', w.server);
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s += 20) {
      driver.keepAwake?.();
      await vi.advanceTimersByTimeAsync(20_000);
    }
  };
  await pass(40);
  expect(w.published).toMatchObject([{ Target: 'c7-ops', Body: { m: 'v', i: 0, d: 300, r: false } }]);
  await pass(120);
  expect(w.published).toHaveLength(3);
  await driver.send(vibrate(20));
  await pass(60);
  expect(w.published.map(({ Body }) => Body.i)).toEqual([0, 0, 0, 20]);
  expect(w.posts()).toEqual([]);
  expect(w.urls).toHaveLength(1);
});
