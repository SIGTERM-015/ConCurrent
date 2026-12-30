import { expect, it } from 'vitest';
import { GONE, LATE, plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// The vibration before a shock when a way fails: it is not repeated, and without one that arrived there is no shock.
const b = setup();
const WARNING = ['vibrate', 50, 500];
const shape = (list) => list.map((c) => [c.mode, c.intensity, c.ms]);
const overUsb = (cable) => shape(cable.pulses());
const overWifi = () => shape(b.outputs());
/** Someone who always has to warn, on a device with both ways. */
async function warned(answer) {
  const { f, key, cable } = await plugged(b.w, answer);
  const vera = await b.w.join(f, 'vera', { ...grant, shock: true, warn: 0 });
  const shock = (durationMs = 300, status = 200) => b.w.json(f.device + '/commands', vera, 'POST', { mode: 'shock', intensity: 20, durationMs }, status);
  return { f, key, cable, vera, shock };
}

it('a phone that goes away after the warning leaves the shock to Wi-Fi, without another warning', async () => {
  const { cable, shock } = await warned();
  const sent = shock();
  await until(() => cable.pulses().length);
  await sleep(200);
  cable.ws.close(1000);
  expect(await sent).toMatchObject({ way: 'wifi', mode: 'shock', acknowledgedLevel: 20 });
  expect(overUsb(cable)).toEqual([WARNING]);
  expect(overWifi()).toEqual([['shock', 20, 300]]);
  expect(b.outputs()[0].at - cable.pulses()[0].at).toBeGreaterThanOrEqual(990);
});

it.each([
  // It may have been felt, also when the hub went away with it.
  ['nobody knows of', null, 'The cable phone did not answer'],
  ['the hub went away with', GONE, 'The hub did not take the order'],
  ['the phone refused', false, 'The hub did not take the order'],
])('a warning that %s is not repeated, and there is no shock', async (_, answer, detail) => {
  const { f, cable, shock } = await warned((o) => (o.type === 'stop' ? true : answer));
  expect(await shock(300, 502)).toEqual({ error: 'send_failed', detail });
  await sleep(1200);
  expect(overUsb(cable)).toEqual([WARNING]);
  expect(overWifi()).toEqual([]);
  expect((await b.w.json(f.device + '/history')).uses).toEqual([]);
});

it('a warning that came too late to the phone was not felt, so it goes over Wi-Fi before the shock', async () => {
  const { cable, shock } = await warned((o) => o.type === 'stop' || LATE);
  expect(await shock()).toMatchObject({ way: 'wifi', mode: 'shock', acknowledgedLevel: 20 });
  expect(overUsb(cable)).toEqual([WARNING]);
  expect(overWifi()).toEqual([WARNING, ['shock', 20, 300]]);
  const [warning, felt] = b.outputs();
  expect(felt.at - warning.at).toBeGreaterThanOrEqual(990);
});

it('a shock that fails after its warning goes over Wi-Fi with the time that is left, and no other warning', async () => {
  const { cable, shock } = await warned(async (o) => o.type === 'stop' || o.mode === 'vibrate' || (await sleep(400), GONE));
  await shock(900);
  expect(overUsb(cable)).toEqual([WARNING, ['shock', 20, 900]]);
  const [first, ...more] = b.outputs();
  expect(more).toEqual([]);
  expect(first).toMatchObject({ mode: 'shock', intensity: 20 });
  expect(first.ms).toBeLessThanOrEqual(500);
  expect(first.at + first.ms - cable.pulses()[1].at).toBeLessThan(1000);
});

it('a stop between a warning and its shock counts also when the way changes', async () => {
  const { f, cable, shock } = await warned();
  const sent = shock(300, 409);
  await until(() => cable.pulses().length);
  cable.ws.close(1000);
  await until(() => cable.closed());
  await b.w.json(f.device + '/stop', b.w.owner, 'POST');
  expect(await sent).toEqual({ error: 'cancelled' });
  await sleep(1200);
  expect(overWifi()).toEqual([]);
});

it('a restart ends an output, and stops it by the way that is there', async () => {
  const { w } = b;
  const { f, cable } = await plugged(w);
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 60_000 });
  await until(() => cable.pulses().length === 2);
  await w.faults({ crash: f.id });
  await until(() => b.stops().length, 9000);
  await sleep(1200);
  expect(b.outputs()).toEqual([]);
  expect(cable.pulses()).toHaveLength(2);
  expect(await w.json(f.device + '/state')).toMatchObject({ mode: null, way: null, stopUnconfirmed: false });
});
