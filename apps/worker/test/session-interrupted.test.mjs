import { expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

// A restart can come at any moment, also before the last change was saved. It always ends the output.
const b = setup();
const shock = (f, durationMs = 600_000, intensity = 40) =>
  b.w.call(f.device + '/commands', b.w.owner, 'POST', { mode: 'shock', intensity, durationMs });

it('sends no more shocks when the mode changed just before a restart', async () => {
  const { w } = b, f = await w.linked(), s = await w.live(f);
  s.hold(50, 'shock', 300);
  await until(() => b.outputs().length === 2);
  await sleep(300);
  s.freeze();
  const t0 = Date.now();
  s.send({ type: 'hold', level: 50, mode: 'vibrate' });
  await sleep(100);
  await w.faults({ crash: f.id });
  await sleep(1800);
  s.close();
  expect(b.outputs().filter((c) => c.at > t0 && c.mode === 'shock')).toEqual([]);
});

for (const [name, putFail, during] of [
  ['ends the output when one save of a stop fails and a restart cuts the stop', 1, true],
  ['ends the output when no save of a stop worked before a restart', 2, false],
])
  it(name, async () => {
    const { w } = b, f = await w.linked();
    await shock(f);
    await sleep(200);
    if (during) w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 600 } : null);
    await w.faults({ set: { putFail } });
    const t0 = Date.now();
    const stop = w.call(f.device + '/stop', w.owner, 'POST').then((r) => r.status);
    if (during) {
      await until(() => b.stops().length);
      await sleep(50);
    } else await stop;
    await w.faults({ crash: f.id, set: { putFail: 0 } });
    await stop;
    await sleep(6000);
    const later = b.outputs().filter((c) => c.at > t0);
    await w.call(f.device + '/stop', w.owner, 'POST');
    expect(later).toEqual([]);
  });

it('never starts later a command that a restart answered with an error', async () => {
  const { w } = b, f = await w.linked();
  const jwt = await w.join(f, 'm', grant);
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 60_000 });
  await sleep(200);
  await w.faults({ set: { dbDelay: 200 } });
  const cmd = shock(f, 1000, 70).then((r) => r.status);
  await until(() => b.stops().length);
  await sleep(100);
  await w.faults({ crash: f.id, set: { dbDelay: 0 } });
  expect(await cmd).toBe(500);
  await sleep(6500);
  expect(b.outputs().filter((c) => c.mode === 'shock')).toEqual([]);
});

it('remembers across restarts that a stop was not confirmed', async () => {
  const { w } = b, f = await w.linked();
  await shock(f);
  await until(() => b.outputs().length === 2);
  await w.faults({ crash: f.id });
  await until(() => b.stops().length, 9000);
  // An automatic stop after the restart must be over, or it is mistaken for the one below.
  await sleep(300);
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 800 } : null);
  const t0 = Date.now();
  const stop = w.call(f.device + '/stop', w.owner, 'POST');
  await until(() => b.stops().some((c) => c.at > t0));
  await w.faults({ crash: f.id });
  await sleep(300);
  await w.faults({ crash: f.id });
  await stop;
  await sleep(5500);
  const before = b.stops().length;
  expect(b.outputs().filter((c) => c.at > t0)).toEqual([]);
  const r = await w.call(f.device + '/link', w.owner, 'DELETE');
  expect(r.status).toBe(200);
  // The stop was never confirmed, so unlinking must stop the device again.
  expect(b.stops().length).toBeGreaterThan(before);
});

it('ends the output when a restart comes while the sender of a stop is checked', async () => {
  const { w } = b, f = await w.linked();
  await shock(f, 20_000);
  await sleep(200);
  await w.faults({ set: { dbDelay: 200 } });
  const t0 = Date.now();
  const stop = w.call(f.device + '/stop', w.owner, 'POST').then((r) => r.status);
  await sleep(80);
  await w.faults({ crash: f.id, set: { dbDelay: 0 } });
  await stop;
  await sleep(4000);
  const later = b.outputs().filter((c) => c.at > t0 + 80);
  await w.call(f.device + '/stop', w.owner, 'POST');
  expect(later).toEqual([]);
});
