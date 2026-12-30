import { expect, it } from 'vitest';
import { cableKey, GONE, onlyUsb, plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// A hub with OpenShock on the cable. Its next firmware refuses less than 300 ms, and it keeps its shockers awake by itself.
const b = setup();
const OPEN = 'openshock';
const send = (f, durationMs, status = 200, more = {}) => b.w.json(f.device + '/commands', b.w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs, ...more }, status);
const { quiet } = b;

it('a hold goes in pulses of a second every 800 ms, and a new level at once', async () => {
  const { f, cable } = await plugged(b.w, undefined, OPEN);
  const s = await b.w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 3);
  const pulses = cable.pulses();
  expect(pulses.map((o) => o.ms)).toEqual([1000, 1000, 1000]);
  expect(pulses[2].at - pulses[0].at).toBeGreaterThanOrEqual(1590);
  expect(pulses[2].at - pulses[0].at).toBeLessThan(2000);
  const asked = Date.now();
  s.hold(60);
  await until(() => cable.pulses().some((o) => o.intensity === 60));
  expect(cable.pulses().at(-1).came - asked).toBeLessThan(300);
  s.lift();
  await until(() => cable.stops().length);
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it.each([1050, 1250, 1950])('a command of %i ms sends nothing under 300 ms, lasts no longer, and shows no failure', async (ms) => {
  const { f, cable } = await onlyUsb(b.w, undefined, OPEN);
  await send(f, ms);
  await quiet(f);
  const pulses = cable.pulses();
  expect(Math.min(...pulses.map((o) => o.ms))).toBeGreaterThanOrEqual(300);
  expect(Math.max(...pulses.map((o) => o.at + o.ms)) - pulses[0].at).toBeLessThanOrEqual(ms + 5);
  expect(cable.stops()).toHaveLength(1);
  expect(await b.w.json(f.device + '/state')).toMatchObject({ stopUnconfirmed: false });
});

it('a hold that reaches its limit ends without a short piece and without an error', async () => {
  const { f, cable } = await onlyUsb(b.w, undefined, OPEN);
  const s = await b.w.live(f, await b.w.join(f, 'vera', { ...grant, maxDuration: 1.05 }));
  s.hold(20);
  await until(() => cable.stops().length);
  s.freeze();
  expect(cable.pulses().map((o) => o.ms)).toEqual([1000]);
  expect(s.errors().filter((e) => e !== 'release_required')).toEqual([]);
  s.close();
});

it('refuses a command that is too short, and does not make one longer to go the other way', async () => {
  const short = await onlyUsb(b.w, undefined, OPEN);
  expect(await send(short.f, 200, 400)).toEqual({ error: 'duration_too_short', detail: '300 ms' });
  expect(short.cable.orders).toEqual([]);
  // 200 ms or less are left when the hub goes away.
  const { f, cable } = await plugged(b.w, async () => (await sleep(300), GONE), OPEN);
  expect(await send(f, 500, 502)).toEqual({ error: 'send_failed', detail: 'The hub did not take the order' });
  expect(cable.pulses().map((o) => o.ms)).toEqual([500]);
  expect(b.outputs()).toEqual([]);
});

it('sends no nudge to a hub with OpenShock', async () => {
  const { f, cable } = await onlyUsb(b.w, undefined, OPEN);
  await b.w.json(f.device, b.w.owner, 'PATCH', { worn: true });
  await sleep(1500);
  expect(cable.orders).toEqual([]);
});

it('a hub that OpenShock says is offline counts as failed, and is tried again when it is back', async () => {
  const { w } = b;
  w.provider.gateway = 404;
  const { f, cable } = await plugged(w, undefined, OPEN);
  w.provider.gateway = 404;
  expect(await w.json(f.device)).toMatchObject({ online: true, ways: [{ way: 'usb', online: true }, { way: 'wifi', online: false }] });
  // OpenShock would say yes to this one.
  expect(await send(f, 300, 200, { way: 'wifi' })).toMatchObject({ way: 'usb' });
  await quiet(f);
  expect(cable.pulses()).toHaveLength(1);
  expect(await send(f, 300, 502, { way: 'wifi', failover: false })).toEqual({ error: 'send_failed', detail: 'OpenShock hub is offline' });
  expect(b.outputs()).toEqual([]);
  w.provider.gateway = 200;
  expect(await send(f, 300, 200, { way: 'wifi' })).toMatchObject({ way: 'wifi' });
  expect(b.outputs()).toHaveLength(1);
});

/** A device with both ways, whose hub was offline for OpenShock the last time that it was asked. */
async function offline() {
  const { w } = b;
  w.provider.gateway = 404;
  const both = await plugged(w, undefined, OPEN);
  w.provider.gateway = 404;
  expect(await send(both.f, 300, 502, { way: 'wifi', failover: false })).toMatchObject({ detail: 'OpenShock hub is offline' });
  return both;
}

it('a hold over USB does not ask OpenShock for its hub, nor wait for it', async () => {
  const { w } = b;
  const { f, cable } = await offline();
  const s = await w.live(f);
  await until(() => w.provider.looks >= 2);
  await sleep(300);
  const { looks } = w.provider;
  w.provider.delay = 500;
  s.hold(20);
  await until(() => cable.pulses().length === 4);
  const at = cable.pulses().map((o) => o.at);
  expect(Math.max(...at.slice(1).map((t, i) => t - at[i]))).toBeLessThan(1000);
  expect(w.provider.looks).toBe(looks);
  s.lift();
  s.close();
});

it('Wi-Fi takes over from USB also when its hub was offline the last time and is back', async () => {
  const { w } = b;
  const { f, cable } = await offline();
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  w.provider.gateway = 200;
  cable.ws.close(1000);
  await until(() => b.outputs().length);
  await until(() => s.last().way === 'wifi');
  expect(s.errors()).toEqual([]);
  s.lift();
  s.close();
});

it('Wi-Fi takes over from a hub that goes away with an order, also when its own was offline the last time', async () => {
  const { w } = b;
  w.provider.gateway = 404;
  const { f } = await plugged(w, () => GONE, OPEN);
  w.provider.gateway = 404;
  expect(await send(f, 300, 502, { way: 'wifi', failover: false })).toMatchObject({ detail: 'OpenShock hub is offline' });
  w.provider.gateway = 200;
  expect(await send(f, 600)).toMatchObject({ way: 'wifi' });
  expect(b.outputs()).toHaveLength(1);
});

it('tells the owner how the shocker is called by radio', async () => {
  const { w } = b;
  const f = await w.linked(OPEN);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: { shocker: 12345, model: 'caixianlin' } });
  const { secret } = await cableKey(w, f);
  expect((await w.call(f.device + '/radio', secret)).status).toBe(403);
  expect((await w.call(f.device + '/radio', await w.join(f, 'vera', grant))).status).toBe(404);
  w.provider.refuse = () => 500;
  expect(await w.json(f.device + '/radio')).toEqual({ radio: null });
  w.provider.reset();
  await w.json(f.device + '/link', w.owner, 'DELETE');
  expect(await w.json(f.device + '/radio')).toEqual({ radio: null });
  expect(await w.json((await w.linked()).device + '/radio')).toEqual({ radio: null });
});
