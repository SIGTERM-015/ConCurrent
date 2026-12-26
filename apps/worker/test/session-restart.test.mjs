import { expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

const b = setup();

it('does not bring a stopped output back after a restart', async () => {
  const { w } = b;
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 40, durationMs: 600_000 });
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 600 } : null);
  const t0 = Date.now();
  const stop = w.call(f.device + '/stop', w.owner, 'POST');
  await until(() => b.stops().length);
  await sleep(100);
  await w.faults({ crash: f.id });
  await stop;
  await sleep(2500);
  const resumed = b.outputs().filter((c) => c.at > t0);
  await w.call(f.device + '/stop', w.owner, 'POST');
  expect(resumed).toEqual([]);
});

it('does not send again after a restart when the finger is up', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(30, 'shock');
  await until(() => b.outputs().length === 2);
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 600 } : null);
  await sleep(500);
  const t0 = Date.now();
  s.lift();
  await until(() => b.stops().length);
  await w.faults({ crash: f.id });
  await sleep(2500);
  expect(b.outputs().filter((c) => c.at > t0)).toEqual([]);
});

it('takes an output up again after a restart, and still stops it', async () => {
  const { w } = b;
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 40, durationMs: 60_000 });
  await until(() => b.outputs().length === 2);
  await w.faults({ crash: f.id });
  await until(() => b.outputs().length === 4, 9000);
  await w.json(f.device + '/stop', w.owner, 'POST');
  const t = Date.now();
  await sleep(1500);
  expect(b.outputs().filter((c) => c.at > t)).toEqual([]);
  expect(b.stops().length).toBeGreaterThan(0);
});

it('keeps a lowered level across a restart', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(90, 'shock', 300);
  await until(() => b.outputs().length === 2);
  await sleep(300);
  s.freeze();
  s.send({ type: 'hold', level: 5, mode: 'shock' });
  await sleep(100);
  await w.faults({ crash: f.id });
  await sleep(1500);
  s.close();
  expect(b.outputs().slice(2).map((c) => c.intensity)).toEqual([5]);
});

it('waits for the old stop when the owner takes over after a restart', async () => {
  const { w } = b;
  const f = await w.linked();
  const jwt = await w.join(f, 'q8', grant);
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 60_000 });
  await sleep(200);
  await w.faults({ crash: f.id });
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { before: 60 } : null);
  const o = await w.live(f);
  o.hold(70);
  await until(() => b.outputs().length === 3);
  o.lift();
  o.close();
  expect(o.errors()).toEqual([]);
  expect(w.provider.calls.slice(0, 4).map((c) => c.intensity ?? c.mode)).toEqual([20, 'stop', 70, 70]);
});
