import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sleep, startWorker, until } from './worker.mjs';

// These run the built Worker in its real runtime, with real timers and a provider that can be slow or refuse.
let w;
beforeAll(async () => {
  w = await startWorker();
});
afterAll(() => w?.dispose());
beforeEach(() => w.provider.reset());

const grant = {
  view: true,
  vibrate: true,
  sound: false,
  shock: false,
  maxIntensity: 30,
  maxDuration: 60,
  cooldown: 0,
  games: false,
  webhooks: false,
};
const outputs = () => w.provider.calls.filter((c) => c.mode !== 'stop');
const stops = () => w.provider.calls.filter((c) => c.mode === 'stop');
const after = (at) => outputs().filter((c) => c.at > at);

it('delivers a hold as back-to-back one-second pulses and stops on release', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(40, 'shock');
  await until(() => outputs().length === 3);
  const [a, b, c] = outputs();
  expect(a).toMatchObject({ mode: 'shock', intensity: 40, ms: 1000 });
  for (const gap of [b.at - a.at, c.at - b.at]) expect(gap).toBeGreaterThan(950);
  s.lift();
  const released = Date.now();
  await until(() => stops().length);
  expect(stops()[0].at - released).toBeLessThan(150);
  await sleep(1300);
  expect(outputs()).toHaveLength(3);
  expect(s.last()).toMatchObject({ simulated: false, mode: null, acknowledgedLevel: 0, stopUnconfirmed: false });
  s.close();
});

it('delivers a long owner one-shot in pulses that a stop interrupts', async () => {
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 100, durationMs: 600_000 });
  await until(() => outputs().length === 3);
  expect(outputs()[0]).toMatchObject({ mode: 'shock', intensity: 100, ms: 1000 });
  await w.json(f.device + '/stop', w.owner, 'POST');
  const stopped = Date.now();
  await sleep(1300);
  expect(after(stopped)).toEqual([]);
});

it('ends a one-shot on time with a shorter last pulse', async () => {
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 1500 });
  await until(() => stops().length);
  expect(outputs()).toHaveLength(2);
  expect(outputs()[0].ms).toBe(1000);
  expect(outputs()[1].ms).toBeLessThanOrEqual(500);
});

it('one person leaving does not disconnect the others', async () => {
  const f = await w.linked();
  const [a, b] = [await w.live(f), await w.live(f, await w.join(f, 'watcher', grant))];
  a.hold(20);
  await until(() => outputs().length);
  b.close();
  await until(() => outputs().length === 3);
  expect(a.closed()).toBeUndefined();
  a.close();
  await until(() => stops().length);
});

it('sends the first pulse of a hold through the broker when the control was in view', async () => {
  const f = await w.linked();
  w.provider.broker = 'up';
  const s = await w.live(f);
  await until(() => w.provider.brokers.size === 1);
  s.send({ type: 'ready' });
  await sleep(200);
  expect(w.provider.calls).toEqual([]);
  s.hold(30);
  await until(() => outputs().length === 3);
  s.lift();
  expect(outputs().map((c) => c.via)).toEqual(['broker', 'broker', 'broker']);
  s.close();
});
