import type { CableOrder, DeviceView, LiveFrame, StateFrame } from '@concurrent/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlSession, PLAYING } from '../control/session';
import { VIEW } from '../samples';
import type { LiveLink } from './client';
import { OfflineClient, type ConcurrentHub } from './offline';

const START = new Date('2026-12-28T20:15:00Z').getTime();
const page = { hidden: false, hide: () => {}, close: () => {} };
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  page.hidden = false;
  vi.stubGlobal('document', { get hidden() { return page.hidden; }, addEventListener: (_: string, fn: () => void) => (page.hide = () => ((page.hidden = true), fn())) });
  vi.stubGlobal('addEventListener', (_: 'pagehide', fn: () => void) => (page.close = fn));
  vi.stubGlobal('fetch', () => { throw new Error('The network was asked'); });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The app with the hub on its cable. It takes every order after `delay` ms, until told otherwise. */
async function setup({ views = [VIEW], delay = 20 } = {}) {
  const orders: Array<{ sent: number; device: string } & CableOrder> = [];
  const told: unknown[] = [];
  const hub: ConcurrentHub = {
    onmessage: null,
    postMessage(text) {
      const message = JSON.parse(text);
      if (message.hello) return say({ devices: views });
      if (!message.order) return void told.push(message);
      const { device, order } = message as { device: string; order: CableOrder };
      orders.push({ sent: Date.now() - START, device, ...order });
      const ok = app.takes(order);
      if (ok !== null) setTimeout(() => say({ device, answer: { n: order.n, ok } }), app.delay);
    },
  };
  /** Null is no answer at all. */
  const app = { delay, takes: (_: CableOrder): boolean | null => true };
  const say = (message: unknown) => hub.onmessage?.({ data: JSON.stringify(message) });
  const client = new OfflineClient(hub);
  const [device] = await client.devices();
  const frames: LiveFrame[] = [];
  const link: LiveLink = client.live('d1', { onFrame: (frame) => frames.push(frame), onClose: () => {} });
  await pass(0);
  frames.length = 0;
  return { app, say, client, device: device!, frames, link, orders, told };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** A finger that stays, saying so every 400 ms as the page does. */
async function hold(link: LiveLink, ms: number, message: { level: number; mode: 'vibrate' | 'shock'; warn?: number; forMs?: number }) {
  for (let at = 0; at < ms; at += 400) {
    link.send({ type: 'hold', ...message });
    await pass(Math.min(400, ms - at));
  }
}
const brief = (orders: Array<{ sent: number } & CableOrder>) => orders.map((o) => (o.type === 'stop' ? [o.sent, 'stop'] : [o.sent, o.mode, o.intensity, o.ms]));
const errors = (frames: LiveFrame[]) => frames.filter((f) => f.type === 'error');
const lastState = (frames: LiveFrame[]) => frames.filter((f): f is StateFrame => f.type === 'state').at(-1);

describe('a hold on the cable', () => {
  it('is a chain of pulses of a second, one every 800 ms, and a stop when the finger lifts', async () => {
    const { link, orders, frames } = await setup();
    await hold(link, 2000, { level: 30, mode: 'vibrate' });
    expect(lastState(frames)).toMatchObject({ mode: 'vibrate', requestedLevel: 30, acknowledgedLevel: 30, simulated: false, busy: false });
    link.send({ type: 'release' });
    await pass(5000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 30, 1000], [800, 'vibrate', 30, 1000], [1600, 'vibrate', 30, 1000], [2000, 'stop']]);
    expect(orders.map((o) => o.n)).toEqual([1, 2, 3, 4]);
    expect(orders[1]).toMatchObject({ device: 'd1', at: START + 800 });
    expect(lastState(frames)).toMatchObject({ mode: null, acknowledgedLevel: 0, lastAckAt: START + 2020, stopUnconfirmed: false });
  });

  it('sends at most one new level every 80 ms, and always the last one', async () => {
    const { link, orders } = await setup({ delay: 5 });
    for (let level = 20; level <= 60; level++) {
      link.send({ type: 'hold', mode: 'vibrate', level });
      await pass(10);
    }
    await pass(100);
    expect(brief(orders)).toEqual([[0, 'vibrate', 20, 1000], [80, 'vibrate', 27, 1000], [160, 'vibrate', 35, 1000], [240, 'vibrate', 43, 1000], [320, 'vibrate', 51, 1000], [400, 'vibrate', 59, 1000], [480, 'vibrate', 60, 1000]]);
  });

  it('rests at level 0 and goes on from there', async () => {
    const { link, orders, frames } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(200);
    await hold(link, 1000, { level: 0, mode: 'vibrate' });
    link.send({ type: 'hold', mode: 'vibrate', level: 50 });
    await pass(20);
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [200, 'stop'], [1200, 'vibrate', 50, 1000]]);
    expect(errors(frames)).toEqual([]);
  });

  it('ends when nothing is heard for 1500 ms, and the finger has to lift first', async () => {
    const { link, orders, frames } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(1600);
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [800, 'vibrate', 40, 1000], [1500, 'stop']]);
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(0);
    expect(errors(frames)).toEqual([{ type: 'error', error: 'heartbeat_lost' }, { type: 'error', error: 'release_required' }]);
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    expect(orders).toHaveLength(4);
  });
});

describe('a stop on the cable', () => {
  it('does not wait for the pulse on its way, and nothing goes after it', async () => {
    const { app, link, orders } = await setup({ delay: 300 });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(50);
    link.send({ type: 'hold', mode: 'vibrate', level: 90 });
    link.send({ type: 'release' });
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [50, 'stop']]);
    app.delay = 20;
    await pass(5000);
    expect(orders).toHaveLength(2);
  });

  it('is tried again after 150 and 400 ms, and then says that it was not confirmed', async () => {
    const { app, link, orders, frames, client } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    app.takes = (order) => order.type !== 'stop';
    link.send({ type: 'release' });
    await pass(1000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [100, 'stop'], [270, 'stop'], [690, 'stop']]);
    expect(lastState(frames)).toMatchObject({ stopUnconfirmed: true, acknowledgedLevel: 0, lastAckAt: START + 20 });
    const refused = client.stop('d1').catch((error) => error);
    await pass(1000);
    expect(await refused).toMatchObject({ status: 502, code: 'stop_failed', detail: 'The hub did not take the order' });
    app.takes = () => true;
    const stopped = client.stop('d1');
    await pass(20);
    expect(await stopped).toMatchObject({ stopUnconfirmed: false });
  });

  it('holds back a new touch until it is over', async () => {
    const { app, link, orders } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    app.takes = () => false;
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 60 });
    await pass(50);
    app.takes = () => true;
    await pass(300);
    expect(brief(orders).slice(1)).toEqual([[100, 'stop'], [270, 'stop'], [290, 'vibrate', 60, 1000]]);
  });

  it('leaves out a new touch that was over before it', async () => {
    const { app, link, orders } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    app.takes = () => false;
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 60 });
    await pass(50);
    link.send({ type: 'release' });
    app.takes = () => true;
    await pass(5000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [100, 'stop'], [270, 'stop']]);
  });

  it('is sent also when nothing seems to be running', async () => {
    const { client, orders } = await setup();
    void client.stop('d1');
    expect(brief(orders)).toEqual([[0, 'stop']]);
  });
});

describe('a shock on the cable', () => {
  it('goes a second after its vibration, and the next one of the same output needs no other', async () => {
    const { link, orders, frames } = await setup();
    link.send({ type: 'hold', mode: 'shock', level: 25, warn: 0 });
    await pass(20);
    expect(lastState(frames)).toMatchObject({ mode: 'shock', warning: true, requestedLevel: 0, acknowledgedLevel: 0 });
    await hold(link, 2000, { level: 25, mode: 'shock', warn: 0 });
    expect(lastState(frames)).toMatchObject({ mode: 'shock', warning: false, acknowledgedLevel: 25 });
    link.send({ type: 'release' });
    await pass(20);
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [1020, 'shock', 25, 1000], [1820, 'shock', 25, 1000], [2020, 'stop']]);
  });

  it('never goes when the finger lifts during the vibration', async () => {
    const { link, orders } = await setup();
    link.send({ type: 'hold', mode: 'shock', level: 25, warn: 0 });
    await pass(400);
    link.send({ type: 'release' });
    await pass(5000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [400, 'stop']]);
  });

  it('never goes when the hub did not take the vibration', async () => {
    const { app, link, orders, frames } = await setup();
    app.takes = (order) => order.type === 'stop';
    await hold(link, 2000, { level: 25, mode: 'shock', warn: 0 });
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [20, 'stop']]);
    expect(errors(frames)[0]).toEqual({ type: 'error', error: 'send_failed', detail: 'The hub did not take the order' });
  });

  it('has one vibration in all the time that was chosen', async () => {
    const { link, orders } = await setup();
    const shock = async () => {
      await hold(link, 1200, { level: 25, mode: 'shock', warn: 60 });
      link.send({ type: 'release' });
      await pass(100);
    };
    await shock();
    await shock();
    await pass(60_000);
    await shock();
    expect(brief(orders).filter(([, what]) => what !== 'stop').map(([, what]) => what)).toEqual(['vibrate', 'shock', 'shock', 'shock', 'vibrate', 'shock']);
  });

  it('has its vibration again in the next touch when another mode went in between', async () => {
    const { link, orders } = await setup();
    link.send({ type: 'hold', mode: 'shock', level: 25, warn: 60 });
    await pass(400);
    await hold(link, 1000, { level: 25, mode: 'vibrate', warn: 60 });
    await hold(link, 200, { level: 25, mode: 'shock', warn: 60 });
    link.send({ type: 'release' });
    await pass(100);
    link.send({ type: 'hold', mode: 'shock', level: 25, warn: 60 });
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [1020, 'vibrate', 25, 1000], [1400, 'shock', 25, 1000], [1600, 'stop'], [1700, 'vibrate', 50, 500]]);
  });

  it('lasts as long as was asked for, without counting the vibration', async () => {
    const { link, orders } = await setup();
    await hold(link, 4000, { level: 25, mode: 'shock', warn: 0, forMs: 1500 });
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [1020, 'shock', 25, 1000], [1820, 'shock', 25, 700], [2520, 'stop']]);
  });

  it('is a tap of its own time in the control, also after a vibration', async () => {
    const { client, device, orders } = await setup();
    const session = new ControlSession(client, device);
    session.connect();
    await pass(0);
    session.selectMode('shock');
    session.warn = 0;
    session.play(PLAYING, () => 25, 500);
    await pass(5000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 50, 500], [1020, 'shock', 25, 500], [1520, 'stop']]);
    expect(session.state).toMatchObject({ holding: false, stop: 'idle', stopUnconfirmed: false, notice: null, link: 'up' });
  });
});

describe('a hub with OpenShock', () => {
  const shock: DeviceView = { ...VIEW, kind: 'openshock' };

  // The app refuses anything under 300 ms for it.
  it.each([
    [900, [[0, 'vibrate', 30, 900], [900, 'stop']]],
    [1050, [[0, 'vibrate', 30, 1000], [1050, 'stop']]],
    [1100, [[0, 'vibrate', 30, 1000], [800, 'vibrate', 30, 300], [1100, 'stop']]],
    [1850, [[0, 'vibrate', 30, 1000], [800, 'vibrate', 30, 1000], [1850, 'stop']]],
  ])('gets no piece that is too short for it, and never more than was asked for (%i ms)', async (forMs, expected) => {
    const { link, orders, frames } = await setup({ views: [shock] });
    await hold(link, 2400, { level: 30, mode: 'vibrate', forMs });
    expect(brief(orders)).toEqual(expected);
    expect(errors(frames).filter((e) => e.type === 'error' && e.error !== 'release_required')).toEqual([]);
  });

  it('is stopped when a new level comes too late for a pulse of its own', async () => {
    const { link, orders, frames } = await setup({ views: [shock] });
    link.send({ type: 'hold', mode: 'vibrate', level: 30, forMs: 1000 });
    await pass(400);
    link.send({ type: 'hold', mode: 'vibrate', level: 30 });
    await pass(400);
    link.send({ type: 'hold', mode: 'vibrate', level: 10 });
    await pass(1000);
    expect(brief(orders)).toEqual([[0, 'vibrate', 30, 1000], [800, 'stop']]);
    expect(errors(frames)).toEqual([]);
  });
});

it('says that it goes over USB while something plays', async () => {
  const { link, frames } = await setup();
  link.send({ type: 'hold', mode: 'vibrate', level: 30 });
  await pass(100);
  expect(lastState(frames)).toMatchObject({ mode: 'vibrate', way: 'usb' });
  link.send({ type: 'release' });
  await pass(100);
  expect(lastState(frames)).toMatchObject({ mode: null, way: null });
});

describe('when something is missing', () => {
  it('an order without an answer in 1500 ms has failed, and the output ends', async () => {
    const { app, link, orders, frames } = await setup();
    app.takes = (order) => (order.type === 'stop' ? true : null);
    await hold(link, 1600, { level: 40, mode: 'vibrate' });
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [1500, 'stop']]);
    expect(errors(frames)).toEqual([{ type: 'error', error: 'send_failed', detail: 'The hub did not take the order' }]);
  });

  it('nothing is sent while the hub is not there, and it can be used once it is back', async () => {
    const { app, say, client, link, orders, frames } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    app.takes = () => null;
    say({ devices: [{ ...VIEW, online: false }] });
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [100, 'stop']]);
    await pass(6000);
    expect(frames).toContainEqual({ type: 'access' });
    expect((await client.device('d1')).online).toBe(false);
    expect(lastState(frames)).toMatchObject({ stopUnconfirmed: true });
    const before = orders.length;
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(1000);
    expect(orders).toHaveLength(before);
    app.takes = () => true;
    say({ devices: [VIEW] });
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(20);
    expect(lastState(frames)).toMatchObject({ acknowledgedLevel: 40, stopUnconfirmed: false });
  });

  it('a device that lost its key is gone', async () => {
    const { say, client, link, orders } = await setup({ views: [VIEW, { ...VIEW, id: 'd2' }] });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    say({ devices: [{ ...VIEW, id: 'd2' }] });
    expect(orders.at(-1)).toMatchObject({ type: 'stop', device: 'd1' });
    expect((await client.devices()).map((d) => d.id)).toEqual(['d2']);
  });

  it.each(['hide', 'close'] as const)('stops when the page is gone (%s)', async (go) => {
    const { link, orders } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    page[go]();
    expect(brief(orders)).toEqual([[0, 'vibrate', 40, 1000], [100, 'stop']]);
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(2000);
    expect(orders).toHaveLength(2);
  });
});

describe('what the owner changes', () => {
  it('goes to the app, and taking it off ends the output', async () => {
    const { client, link, orders, frames, told } = await setup();
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(100);
    expect(await client.updateDevice('d1', { worn: false })).toMatchObject({ worn: false, cap: 100, start: 20 });
    await pass(20);
    expect(brief(orders).at(-1)).toEqual([100, 'stop']);
    expect(errors(frames)).toEqual([{ type: 'error', error: 'not_worn' }]);
    link.send({ type: 'release' });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    await pass(20);
    expect(orders).toHaveLength(2);
    expect(told).toEqual([{ device: 'd1', change: { worn: false } }]);
  });

  it('a pause holds the others back, not the owner, and ends by itself', async () => {
    const { client, link, orders, told } = await setup();
    const pausedUntil = new Date(START + 600_000).toISOString();
    expect(await client.updateDevice('d1', { pausedUntil })).toMatchObject({ paused: true, pausedUntil });
    link.send({ type: 'hold', mode: 'vibrate', level: 40 });
    expect(orders).toHaveLength(1);
    expect(told).toEqual([{ device: 'd1', change: { pausedUntil } }]);
    link.send({ type: 'release' });
    await pass(600_000);
    expect(await client.device('d1')).toMatchObject({ paused: false, pausedUntil: null });
  });
});

it('several devices of one hub follow one print', async () => {
  const { client, orders } = await setup({ views: [VIEW, { ...VIEW, id: 'd2', name: 'Banda' }] });
  const [first, second] = (await client.devices()).map((d) => new ControlSession(client, d));
  first!.connect();
  second!.connect();
  await pass(0);
  first!.lead([second!]);
  first!.press(1, 35);
  await pass(100);
  first!.release(1);
  await pass(20);
  expect(orders.map((o) => [o.sent, o.device, o.type])).toEqual([[0, 'd1', 'pulse'], [0, 'd2', 'pulse'], [100, 'd2', 'stop'], [100, 'd1', 'stop']]);
});

it('takes a device that the app kept from before a device could follow the account', async () => {
  const { ownWarn: _, ...before } = VIEW;
  const { device } = await setup({ views: [{ ...before, warn: 600 } as DeviceView] });
  expect(device).toMatchObject({ id: 'd1', warn: 600, ownWarn: false });
});

it('takes a device from a newer server, and asks the server for nothing', async () => {
  const { client, device } = await setup({ views: [{ ...VIEW, ground: 'new', grant: { ...VIEW.grant, dance: true } } as DeviceView] });
  expect(device).toMatchObject({ id: 'd1', online: true, cap: 100, ways: [{ way: 'usb', online: true }] });
  expect(await client.me()).toMatchObject({ spaces: [] });
  await expect(client.history('d1')).rejects.toThrow('Offline');
});
