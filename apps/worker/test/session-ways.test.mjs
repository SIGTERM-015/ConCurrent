import { expect, it } from 'vitest';
import { cableKey, GONE, LATE, onlyUsb, phone, plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// USB and Wi-Fi are two ways to the same hub: which one a command takes, and what happens when it fails.
const b = setup();
const send = (f, choice = {}, status = 200) => b.w.json(f.device + '/commands', b.w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300, ...choice }, status);
const { quiet } = b;
const REFUSED = { error: 'send_failed', detail: 'PiShock authentication failed (HTTP 401)' };
const AWAY = { error: 'send_failed', detail: 'The cable phone is not connected' };
const NOT_TAKEN = { error: 'send_failed', detail: 'The hub did not take the order' };
const refuse = () => (b.w.provider.refuse = (c) => (c.mode === 'stop' ? undefined : 401));

it('goes over USB while it is online, or else over Wi-Fi, and says which one', async () => {
  const { f, cable } = await plugged(b.w);
  expect(await send(f)).toMatchObject({ way: 'usb', acknowledgedLevel: 20 });
  await quiet(f);
  expect(await b.w.json(f.device + '/state')).toMatchObject({ way: null, simulated: false });
  expect([cable.pulses().length, b.outputs().length]).toEqual([1, 0]);
  cable.ws.close(1000);
  await until(() => cable.closed());
  expect(await send(f)).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect([cable.pulses().length, b.outputs().length]).toEqual([1, 1]);
});

it('goes by the way that was chosen, and the next one without a choice by the usual one', async () => {
  const { f, cable } = await plugged(b.w);
  for (const [choice, way, usb, wifi] of [[{ way: 'wifi' }, 'wifi', 0, 1], [{ way: 'usb' }, 'usb', 1, 1], [{ way: 'wifi', failover: false }, 'wifi', 1, 2], [{}, 'usb', 2, 2]]) {
    expect(await send(f, choice), JSON.stringify(choice)).toMatchObject({ way });
    expect([cable.pulses().length, b.outputs().length], JSON.stringify(choice)).toEqual([usb, wifi]);
    await quiet(f);
  }
});

it('a way that fails gives over to the other, in both directions, with no more time than was asked for', async () => {
  const { f, cable } = await plugged(b.w, () => GONE);
  const began = Date.now();
  expect(await send(f, { durationMs: 600 })).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect(cable.pulses()).toMatchObject([{ intensity: 20, ms: 600 }]);
  const [taken] = b.outputs();
  expect(taken).toMatchObject({ mode: 'vibrate', intensity: 20 });
  expect(taken.ms).toBeLessThanOrEqual(600);
  expect(taken.at + taken.ms - cable.pulses()[0].at).toBeLessThan(700);
  await quiet(f);
  expect(Date.now() - began).toBeLessThan(1500);

  const g = await plugged(b.w);
  refuse();
  expect(await send(g.f, { way: 'wifi' })).toMatchObject({ way: 'usb', acknowledgedLevel: 20 });
  expect(b.outputs()).toMatchObject([{ refused: 401 }]);
  expect(g.cable.pulses()).toHaveLength(1);
  expect(g.cable.pulses()[0].ms).toBeLessThanOrEqual(300);
});

it('without failover a way that fails is the end of it', async () => {
  const { f, cable } = await plugged(b.w, () => GONE);
  expect(await send(f, { failover: false }, 502)).toEqual(NOT_TAKEN);
  expect(b.outputs()).toEqual([]);
  await until(() => cable.closed());
  expect(await send(f, { way: 'usb', failover: false }, 502)).toEqual(AWAY);
  expect(b.outputs()).toEqual([]);
  const g = await plugged(b.w);
  refuse();
  expect(await send(g.f, { way: 'wifi', failover: false }, 502)).toEqual(REFUSED);
  expect(g.cable.pulses()).toEqual([]);
});

it('what the phone refuses while it stays there does not go over Wi-Fi', async () => {
  const { f, cable } = await plugged(b.w, (o) => o.type === 'stop');
  expect(await send(f, { durationMs: 2000 }, 502)).toEqual(NOT_TAKEN);
  await sleep(1200);
  expect([cable.pulses().length, b.outputs().length]).toEqual([1, 0]);
});

it('a pulse that came too late to the phone goes over Wi-Fi with the time that is left, and the phone stays', async () => {
  const { f, cable } = await plugged(b.w, async (o) => o.type === 'stop' || (await sleep(200), LATE));
  expect(await send(f, { durationMs: 900 })).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  const [taken, ...more] = b.outputs();
  expect(more).toEqual([]);
  expect(taken).toMatchObject({ mode: 'vibrate', intensity: 20 });
  expect(taken.ms).toBeLessThanOrEqual(700);
  await quiet(f);
  expect(cable.pulses()).toHaveLength(1);
  expect(cable.closed()).toBeUndefined();
});

it('a phone that takes longer than the server waits is given up on, whatever it says then', async () => {
  const { f, cable } = await plugged(b.w, async (o) => o.type === 'stop' || (await sleep(1700), LATE));
  expect(await send(f, { durationMs: 3000 })).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect(cable.closed()).toBe(1011);
  await b.w.json(f.device + '/stop', b.w.owner, 'POST');
});

it('a hold goes on over Wi-Fi after a pulse that came too late', async () => {
  let late = false;
  const { f, cable } = await plugged(b.w, (o) => o.type === 'stop' || !late || LATE);
  const s = await b.w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  late = true;
  await until(() => b.outputs().length === 2);
  expect(s.last()).toMatchObject({ mode: 'vibrate', way: 'wifi' });
  expect(s.errors()).toEqual([]);
  expect(cable.pulses()).toHaveLength(3);
  s.lift();
  s.close();
});

it('a pulse that came too late ends the output when it may not go another way, or there is none', async () => {
  const { f, cable } = await plugged(b.w, (o) => o.type === 'stop' || LATE);
  expect(await send(f, { durationMs: 2000, failover: false }, 502)).toEqual(NOT_TAKEN);
  const g = await onlyUsb(b.w, (o) => o.type === 'stop' || LATE);
  expect(await send(g.f, { durationMs: 2000 }, 502)).toEqual(NOT_TAKEN);
  await sleep(1200);
  expect([cable.pulses().length, g.cable.pulses().length, b.outputs().length]).toEqual([1, 1, 0]);
});

it('a stop on the phone ends the hold of somebody else, also when the server never hears of it', async () => {
  let muted = false;
  const { f, cable } = await plugged(b.w, (o) => o.type === 'stop' || !muted);
  const s = await b.w.live(f, await b.w.join(f, 'vera', { ...grant, shock: true }));
  s.hold(25, 'shock');
  await until(() => cable.pulses().length === 2);
  muted = true;
  await until(() => s.errors().includes('send_failed'));
  await sleep(1500);
  expect(b.outputs()).toEqual([]);
  expect(cable.pulses()).toHaveLength(3);
  expect(s.last()).toMatchObject({ mode: null, way: null });
  s.lift();
  s.close();
});

it.each([
  ['pishock', [403, 405, 410, 412, 416, 503]],
  ['openshock', [403, 412]],
])('what the account of %s does not allow does not go over USB', async (kind, codes) => {
  const { f, cable } = await plugged(b.w, undefined, kind);
  for (const status of codes) {
    b.w.provider.refuse = (c) => (c.mode === 'stop' ? undefined : status);
    expect(await send(f, { way: 'wifi', mode: 'shock', intensity: 90, durationMs: 1000 }, 502), String(status)).toMatchObject({ error: 'send_failed', detail: expect.stringContaining(`HTTP ${status}`) });
  }
  expect(cable.pulses()).toEqual([]);
});

it('a way that is missing or out of reach counts as failed at once', async () => {
  const f = await b.w.linked();
  expect(await send(f, { way: 'usb' })).toMatchObject({ way: 'wifi' });
  await quiet(f);
  expect(await send(f, { way: 'usb', failover: false }, 502)).toEqual(AWAY);
  await cableKey(b.w, f);
  expect(await send(f, { way: 'usb' })).toMatchObject({ way: 'wifi' });
  const { f: g, cable } = await onlyUsb(b.w);
  expect(await send(g, { way: 'wifi' })).toMatchObject({ way: 'usb' });
  await quiet(g);
  expect(await send(g, { way: 'wifi', failover: false }, 502)).toEqual({ error: 'send_failed', detail: 'No account is linked' });
  expect(cable.pulses()).toHaveLength(1);
});

it('says why when no way is left', async () => {
  const { f, key, cable } = await plugged(b.w, () => GONE);
  refuse();
  expect(await send(f, {}, 502)).toEqual(REFUSED);
  const back = await phone(b.w, f, key.secret, () => GONE);
  expect(await send(f, { way: 'wifi' }, 502)).toEqual(NOT_TAKEN);
  expect([cable.pulses().length, back.pulses().length, b.outputs().length]).toEqual([1, 1, 2]);
  expect(await b.w.json(f.device + '/state')).toMatchObject({ mode: null, way: null });
  const history = await b.w.json(f.device + '/history');
  expect(history.uses).toEqual([]);
});

it('a device without any way is the simulator, whatever way is asked for', async () => {
  const f = await b.w.fixture('pishock');
  for (const choice of [{}, { way: 'usb' }, { way: 'wifi', failover: false }]) {
    expect(await send(f, choice)).toMatchObject({ simulated: true, way: null, acknowledgedLevel: 20 });
    await quiet(f);
  }
  // It does not move to a hub that comes while it plays.
  await send(f, { durationMs: 30_000 });
  const cable = await phone(b.w, f, (await cableKey(b.w, f)).secret);
  await expect.poll(async () => (await b.w.json(f.device + '/state')).mode).toBe(null);
  await sleep(1000);
  expect(cable.pulses()).toEqual([]);
});

it('a stop with nothing running goes to every way that is online', async () => {
  const { f, cable } = await plugged(b.w);
  expect(await b.w.json(f.device + '/stop', b.w.owner, 'POST')).toMatchObject({ stopUnconfirmed: false });
  await until(() => cable.stops().length === 1 && b.stops().length === 1);
  b.w.provider.refuse = () => 503;
  expect(await b.w.json(f.device + '/stop', b.w.owner, 'POST')).toMatchObject({ stopUnconfirmed: false });
  expect(cable.stops()).toHaveLength(2);
});
