import { expect, it } from 'vitest';
import { cableKey, phone, plugged } from './cable.mjs';
import { setup, sleep, until } from './faults.mjs';

// The phone with the hub can go away at any moment. Then nothing is sent, and never through PiShock instead.
const b = setup();
const vibrate = { mode: 'vibrate', intensity: 20, durationMs: 300 };
const AWAY = { error: 'send_failed', detail: 'The cable phone is not connected' };
const SILENT = { error: 'send_failed', detail: 'The cable phone did not answer' };
const errors = (s) => s.frames.filter((x) => x.type === 'error');
/** A finger still down is also told to lift, before or after. */
const failures = (s) => errors(s).filter((x) => x.error !== 'release_required');

it('refuses every output while the phone is not there, and PiShock hears nothing', async () => {
  const { w } = b;
  const f = await w.linked();
  w.provider.broker = 'up';
  await cableKey(w, f);
  // Opening the page gets the way ready, and putting it on keeps it awake.
  const s = await w.live(f);
  s.send({ type: 'ready' });
  expect(await w.json(f.device, w.owner, 'PATCH', { worn: true })).toMatchObject({ cable: true, linked: true, online: false });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', vibrate, 502)).toEqual(AWAY);
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, mode: 'shock', warn: 0 }, 502)).toEqual(AWAY);
  s.hold(20);
  await until(() => errors(s).length);
  expect(errors(s)[0]).toEqual({ type: 'error', ...AWAY });
  s.lift();
  expect(await w.json(f.device + '/state')).toMatchObject({ simulated: false, mode: null, stopUnconfirmed: false });
  expect(await w.json(f.device + '/stop', w.owner, 'POST', undefined, 502)).toEqual({ error: 'stop_failed', detail: 'The cable phone is not connected' });
  await w.faults({ crash: f.id });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', vibrate, 502)).toEqual(AWAY);
  await sleep(1200);
  expect(w.provider.calls).toEqual([]);
  expect(w.provider.brokers.size).toBe(0);
});

it('ends a hold when the phone goes away, and stops the device when it is back', async () => {
  const { w } = b;
  const { f, key, cable } = await plugged(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  const gone = Date.now();
  cable.ws.close(1000);
  await until(() => failures(s).length);
  expect(Date.now() - gone).toBeLessThan(1000);
  expect(failures(s)).toEqual([{ type: 'error', ...AWAY }]);
  await until(() => s.last().stopUnconfirmed);
  s.lift();
  expect(await w.json(f.device)).toMatchObject({ online: false });
  const back = await phone(w, f, key.secret);
  await until(() => !s.last().stopUnconfirmed);
  expect(back.orders).toMatchObject([{ type: 'stop' }]);
  s.hold(30);
  await until(() => back.pulses().length);
  expect(back.pulses()[0]).toMatchObject({ intensity: 30, ms: 1000 });
  expect(w.provider.calls).toEqual([]);
  s.close();
});

it('gives up on a phone that does not answer, and closes its socket', async () => {
  const { w } = b;
  const { f, key, cable } = await plugged(w, () => null);
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length);
  const asked = cable.pulses()[0].came;
  await sleep(700);
  expect(cable.closed()).toBeUndefined();
  // A stop goes all the same, right away.
  const lifted = Date.now();
  s.lift();
  await until(() => cable.stops().length);
  expect(cable.stops()[0].came - lifted).toBeLessThan(200);
  await until(() => cable.closed());
  expect(cable.closed()).toBe(1011);
  expect(cable.closedAt() - asked).toBeGreaterThanOrEqual(1450);
  expect(cable.closedAt() - asked).toBeLessThan(2000);
  await until(() => s.last().stopUnconfirmed);
  expect(await w.json(f.device)).toMatchObject({ cable: true, online: false });
  expect(cable.pulses()).toHaveLength(1);

  const again = await phone(w, f, key.secret, (o) => (o.type === 'stop' ? true : null));
  await until(() => !s.last().stopUnconfirmed);
  expect(await w.json(f.device + '/commands', w.owner, 'POST', vibrate, 502)).toEqual(SILENT);
  await until(() => again.closed());
  expect(again.closed()).toBe(1011);
  expect(w.provider.calls).toEqual([]);
  s.close();
});

it('says so when the hub did not take the order', async () => {
  const { w } = b;
  const { f, cable } = await plugged(w, (o) => o.type === 'stop');
  expect(await w.json(f.device + '/commands', w.owner, 'POST', vibrate, 502)).toEqual({ error: 'send_failed', detail: 'The hub did not take the order' });
  expect(cable.orders.map((o) => o.type)).toEqual(['pulse', 'stop']);
  expect(cable.closed()).toBeUndefined();
  expect(await w.json(f.device)).toMatchObject({ online: true });
  expect(w.provider.calls).toEqual([]);
});

it('turns on and off also when the stop is not confirmed', async () => {
  const { w } = b;
  const f = await w.linked();
  w.provider.refuse = (c) => (c.mode === 'stop' ? 503 : undefined);
  await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 30_000 });
  const key = await cableKey(w, f);
  expect(await w.json(f.device)).toMatchObject({ cable: true });
  const calls = w.provider.calls.length;
  let silent = false;
  const cable = await phone(w, f, key.secret, () => (silent ? null : true));
  // The stop that PiShock refused goes to the hub as soon as it is there.
  await until(() => cable.stops().length);
  await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 30_000 });
  silent = true;
  await w.json(f.device + '/keys/' + key.id, w.owner, 'DELETE', undefined, 204);
  expect(await w.json(f.device)).toMatchObject({ cable: false });
  // It did not answer the stop either, which is what its socket was closed for. The next upgrade says that the key is gone.
  await until(() => cable.closed());
  expect(cable.closed()).toBe(1011);
  expect((await w.call(f.device, key.secret)).status).toBe(401);
  await sleep(1200);
  expect(w.provider.calls).toHaveLength(calls);
});

it('the last socket of a phone is the one that counts, and a hold goes on through it', async () => {
  const { w } = b;
  const { f, key, cable: first } = await plugged(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  const second = await phone(w, f, key.secret);
  await until(() => first.closed());
  expect(first.closed()).toBe(1000);
  await until(() => second.pulses().length === 2);
  expect(await w.json(f.device)).toMatchObject({ online: true });
  // Each socket begins with the clock of the server, before any order.
  for (const { clocks } of [first, second]) expect(clocks).toEqual([{ at: expect.any(Number), before: 0 }]);
  expect(second.clocks[0].at).toBeLessThanOrEqual(second.pulses()[0].at);
  expect(errors(s)).toEqual([]);
  s.lift();
  await until(() => second.stops().length);
  s.close();
});

it('takes nothing from the phone but answers', async () => {
  const { w } = b;
  for (const message of [{ type: 'hold', level: 50, mode: 'shock' }, { type: 'release' }, { n: 1, ok: true, info: 'x' }, 'nonsense']) {
    const { f, cable } = await plugged(w);
    cable.ws.send(JSON.stringify(message));
    await until(() => cable.closed());
    expect(cable.closed()).toBe(1008);
    expect(cable.orders).toEqual([]);
    expect(await w.json(f.device)).toMatchObject({ online: false });
  }
  expect(w.provider.calls).toEqual([]);
});

it('ends an output after a restart, and stops the hub when its phone is back', async () => {
  const { w } = b;
  const { f, key, cable } = await plugged(w);
  await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 60_000 });
  await until(() => cable.pulses().length === 2);
  await w.faults({ crash: f.id });
  await sleep(1500);
  expect(await w.json(f.device)).toMatchObject({ cable: true });
  const back = await phone(w, f, key.secret);
  await until(() => back.stops().length);
  await sleep(1200);
  expect(back.pulses()).toEqual([]);
  expect(cable.pulses()).toHaveLength(2);
  expect(await w.json(f.device + '/state')).toMatchObject({ mode: null, stopUnconfirmed: false });
  await w.json(f.device + '/commands', w.owner, 'POST', vibrate);
  expect(back.pulses()).toMatchObject([{ mode: 'vibrate', intensity: 20, ms: 300 }]);
  expect(w.provider.calls).toEqual([]);
});
