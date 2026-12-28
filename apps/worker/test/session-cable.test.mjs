import { expect, it } from 'vitest';
import { cableKey, phone, plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// The hub is on the USB cable of a phone of its owner. While that lasts, PiShock hears nothing.
const b = setup();
const all = { ...grant, shock: true };
const sent = (cable) => cable.pulses().map((o) => [o.mode, o.intensity, o.ms]);
const send = (f, jwt, command, status) => b.w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300, ...command }, status);
const quiet = (f) => expect.poll(async () => (await b.w.json(f.device + '/state')).mode, { timeout: 4000 }).toBe(null);
const outcomes = async (f) => (await b.w.db.prepare('SELECT outcome FROM audit_log WHERE deviceId=? ORDER BY id').bind(f.id).all()).results.map((r) => r.outcome);

it('a hold goes to the phone in pulses of a second, a new level at once, and a release stops it', async () => {
  const { f, cable } = await plugged(b.w);
  const s = await b.w.live(f);
  const began = Date.now();
  s.hold(20);
  await until(() => cable.pulses().length === 3);
  const pulses = cable.pulses();
  expect(sent(cable)).toEqual([['vibrate', 20, 1000], ['vibrate', 20, 1000], ['vibrate', 20, 1000]]);
  expect(cable.orders.map((o) => o.n)).toEqual([1, 2, 3]);
  for (const [i, { at }] of pulses.entries()) expect(at - (i ? pulses[i - 1].at : began), 'pulse ' + i).toBeLessThan(i ? 1000 : 500);
  expect(pulses[2].at - pulses[0].at).toBeGreaterThanOrEqual(1590);
  const asked = Date.now();
  s.hold(60, 'shock');
  await until(() => cable.pulses().some((o) => o.intensity === 60));
  expect(cable.pulses().at(-1)).toMatchObject({ mode: 'shock', intensity: 60, ms: 1000 });
  expect(cable.pulses().at(-1).came - asked).toBeLessThan(300);
  await until(() => s.last().acknowledgedLevel === 60);
  const lifted = Date.now();
  s.lift();
  await until(() => cable.stops().length);
  expect(cable.stops()[0].came - lifted).toBeLessThan(200);
  await until(() => s.last().acknowledgedLevel === 0);
  expect(s.last()).toMatchObject({ simulated: false, mode: null, stopUnconfirmed: false });
  const count = cable.pulses().length;
  await sleep(1200);
  expect(cable.pulses()).toHaveLength(count);
  expect(s.errors()).toEqual([]);
  expect((await b.w.json(f.device + '/history')).uses).toMatchObject([{ mode: 'shock', intensity: 60, who: 'owner' }, { mode: 'vibrate', intensity: 20, who: 'owner' }]);
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it('a rest and the last pulse of a command are no longer than they should', async () => {
  const { f, cable } = await plugged(b.w);
  await send(f, b.w.owner, { durationMs: 1200 });
  await quiet(f);
  const [first, second] = cable.pulses();
  expect(first.ms).toBe(1000);
  expect(second.ms).toBeGreaterThan(300);
  expect(second.ms).toBeLessThanOrEqual(400);
  const s = await b.w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 3);
  const stops = cable.stops().length;
  s.hold(0);
  await until(() => cable.stops().length === stops + 1);
  s.hold(30);
  await until(() => cable.pulses().at(-1).intensity === 30);
  s.lift();
  s.close();
  expect(b.w.provider.calls).toEqual([]);
});

it('a stop does not wait for the answer to a pulse', async () => {
  // The phone answers the stop at once, and the pulse before it much later.
  const { f, cable } = await plugged(b.w, async (o) => (o.type === 'pulse' && (await sleep(900)), true));
  const s = await b.w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length);
  const lifted = Date.now();
  s.lift();
  await until(() => cable.stops().length);
  expect(cable.stops()[0].came - lifted).toBeLessThan(200);
  // And another once the pulse landed.
  await until(() => cable.stops().length === 2);
  await until(() => s.last().mode === null && !s.last().stopUnconfirmed);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  const asked = Date.now();
  const stop = b.w.json(f.device + '/stop', b.w.owner, 'POST');
  await until(() => cable.stops().length === 3);
  expect(cable.stops()[2].came - asked).toBeLessThan(200);
  expect(await stop).toMatchObject({ mode: null, stopUnconfirmed: false });
  await sleep(1000);
  expect(cable.pulses()).toHaveLength(2);
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it('a warning goes a second before a shock, for the others and for its owner', async () => {
  const { f, cable } = await plugged(b.w);
  const vera = await b.w.join(f, 'vera', { ...all, warn: 0 });
  await send(f, vera, { mode: 'shock' });
  await quiet(f);
  await send(f, b.w.owner, { mode: 'shock', warn: 0 });
  await quiet(f);
  expect(sent(cable)).toEqual([['vibrate', 50, 500], ['shock', 20, 300], ['vibrate', 50, 500], ['shock', 20, 300]]);
  const [warning, shock] = cable.pulses();
  expect(shock.at - warning.at).toBeGreaterThanOrEqual(990);
  expect(shock.at - warning.at).toBeLessThan(1400);
  // Without the phone in between there is no shock.
  const s = await b.w.live(f, vera);
  s.hold(20, 'shock');
  await until(() => cable.pulses().length === 5);
  await sleep(200);
  cable.ws.close(1000);
  const next = await phone(b.w, f, (await cableKey(b.w, f)).secret);
  await until(() => s.errors().length);
  await sleep(1200);
  expect(sent(cable).slice(4)).toEqual([['vibrate', 50, 500]]);
  expect(next.pulses()).toEqual([]);
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it('a guest has their own limits, and pause, worn and the history are the same', async () => {
  const { f, cable } = await plugged(b.w);
  const link = await b.w.json(f.device + '/invitations', b.w.owner, 'POST', { kind: 'guest', grant }, 201);
  const guest = 'cg_' + link.id;
  await send(f, guest, { intensity: 90 });
  expect(sent(cable)).toEqual([['vibrate', 30, 300]]);
  await quiet(f);
  expect(await send(f, guest, { mode: 'shock' }, 403)).toEqual({ error: 'mode_denied' });
  const s = await b.w.live(f, guest);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  await b.w.json(f.device, b.w.owner, 'PATCH', { paused: true });
  expect(cable.orders.at(-1).type).toBe('stop');
  expect(await send(f, guest, {}, 403)).toEqual({ error: 'paused' });
  await send(f, b.w.owner, { durationMs: 30_000 });
  await b.w.json(f.device, b.w.owner, 'PATCH', { worn: false });
  expect(cable.orders.at(-1).type).toBe('stop');
  const count = cable.pulses().length;
  expect(await send(f, b.w.owner, {}, 409)).toEqual({ error: 'not_worn' });
  await sleep(1000);
  expect(cable.pulses()).toHaveLength(count);
  expect(await outcomes(f)).toEqual(['sent', 'mode_denied', 'sent', 'paused', 'sent', 'not_worn']);
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it('turning it on ends what goes through PiShock, and turning it off what goes through the phone', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(20);
  await until(() => b.outputs().length);
  const key = await cableKey(w, f);
  const on = Date.now();
  expect(w.provider.modes().at(-1)).toBe('stop');
  const cable = await phone(w, f, key.secret);
  const calls = w.provider.calls.length;
  await until(() => s.errors().includes('release_required'));
  await sleep(1200);
  // The finger is still down, and nothing moved over.
  expect(cable.pulses()).toEqual([]);
  s.lift();
  await sleep(50);
  s.hold(30);
  await until(() => cable.pulses().length);
  expect(w.provider.calls).toHaveLength(calls);
  expect(b.outputs().filter((c) => c.at > on)).toEqual([]);

  await w.json(f.device + '/keys/' + key.id, w.owner, 'DELETE', undefined, 204);
  expect(cable.orders.at(-1).type).toBe('stop');
  await until(() => cable.closed());
  expect(cable.closed()).toBe(4403);
  await sleep(1200);
  expect(w.provider.calls).toHaveLength(calls);
  s.lift();
  await sleep(50);
  s.hold(40);
  await until(() => w.provider.calls.length > calls);
  expect(w.provider.calls[calls]).toMatchObject({ mode: 'vibrate', intensity: 40 });
  s.lift();
  s.close();
});
