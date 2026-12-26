import { expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

const b = setup();
const rhythm = (s, levels, every, mode = 'vibrate') =>
  (async () => {
    for (const level of levels) {
      s.send({ type: 'hold', level, mode });
      await sleep(every);
    }
  })();

/** A linked PiShock with a hold running over the broker. */
async function overBroker(jwt) {
  const { w } = b;
  const f = await w.linked();
  w.provider.broker = 'up';
  const s = await w.live(f, jwt && (await jwt(f)));
  s.hold(10);
  await until(() => w.provider.calls.some((c) => c.via === 'broker'));
  return { f, s };
}

it('sends a new level through the broker in under 300 ms', async () => {
  const { w } = b;
  const { s } = await overBroker();
  const delays = [];
  for (const level of [20, 30, 40, 50, 60]) {
    s.hold(level);
    const asked = Date.now();
    const call = await until(() => b.outputs().find((c) => c.intensity === level));
    expect(call).toMatchObject({ via: 'broker', target: 'c7-ops/1001', ms: 1000 });
    delays.push(call.at - asked);
    await sleep(130);
  }
  expect(Math.max(...delays)).toBeLessThan(300);
  s.lift();
  await until(() => b.stops().length);
  expect(b.stops()[0].via).toBe('broker');
  await sleep(1200);
  expect(w.provider.modes().at(-1)).toBe('stop');
  expect(w.log.join() + JSON.stringify(s.frames)).not.toMatch(/ApiKey|Username/);
  s.close();
});

it('sends a new mode at once, checking the grant again', async () => {
  const { w } = b;
  const { s } = await overBroker((f) => w.join(f, 'm', grant));
  s.hold(10, 'shock');
  const asked = Date.now();
  await until(() => s.errors().includes('mode_denied'));
  expect(b.stops()[0].at - asked).toBeLessThan(300);
  expect(b.outputs().every((c) => c.mode === 'vibrate')).toBe(true);
  expect(w.provider.modes().at(-1)).toBe('stop');
  s.close();
});

it('rests inside one output: quiet at once, no new cooldown, one audit row, and the time limit goes on', async () => {
  const { w } = b;
  const { f, s } = await overBroker((f) => w.join(f, 'm', { ...grant, maxDuration: 4, cooldown: 30 }));
  const started = b.outputs()[0].at;
  s.hold(0);
  const asked = Date.now();
  await until(() => b.stops().length);
  expect(b.stops()[0].at - asked).toBeLessThan(150);
  await until(() => s.last().acknowledgedLevel === 0);
  const before = b.outputs().length;
  await sleep(1700);
  expect(b.outputs()).toHaveLength(before);
  s.hold(25);
  const again = Date.now();
  const next = await until(() => b.outputs().find((c) => c.intensity === 25));
  expect(next.at - again).toBeLessThan(300);
  await until(() => b.stops().length >= 2);
  s.freeze();
  expect(s.errors().filter((e) => e !== 'release_required')).toEqual([]);
  expect(b.stops().at(-1).at - started).toBeGreaterThan(3500);
  expect(b.stops().at(-1).at - started).toBeLessThan(4300);
  const { results } = await w.db.prepare('SELECT outcome FROM audit_log WHERE deviceId=?').bind(f.id).all();
  expect(results).toEqual([{ outcome: 'sent' }]);
  s.close();
});

it('a rest ends with a release or with lost heartbeats, and a level of 0 starts nothing', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(0);
  await sleep(400);
  expect(w.provider.calls).toEqual([]);
  s.hold(10);
  await until(() => b.outputs().length);
  s.hold(0);
  await until(() => b.stops().length);
  s.freeze();
  await until(() => s.errors().includes('heartbeat_lost'));
  s.lift();
  s.hold(10);
  await until(() => b.outputs().length === 2);
  s.hold(0);
  s.lift();
  await until(() => s.last().acknowledgedLevel === 0);
  await sleep(1200);
  expect(b.outputs()).toHaveLength(2);
  expect(s.errors()).toEqual(['heartbeat_lost']);
  s.close();
});

it('keeps the device quiet when a rest begins while a pulse is on its way', async () => {
  const { w } = b;
  const f = await w.linked();
  w.provider.delay = 500;
  const s = await w.live(f);
  s.hold(10);
  await until(() => b.outputs().length);
  s.hold(0);
  await until(() => b.stops().length === 2);
  await sleep(1500);
  expect(b.outputs()).toHaveLength(1);
  expect(s.last().acknowledgedLevel).toBe(0);
  expect(s.errors()).toEqual([]);
  s.lift();
  s.close();
});

it('goes on after a rest that overtook a level the broker never answered', async () => {
  const { w } = b;
  const { s } = await overBroker();
  w.provider.broker = 'silent';
  s.hold(20);
  await until(() => b.outputs().some((c) => c.intensity === 20));
  s.hold(0);
  await until(() => b.stops().some((c) => !c.via));
  s.hold(30);
  await until(() => b.outputs().some((c) => c.intensity === 30));
  expect(b.outputs().some((c) => c.intensity === 20 && !c.via)).toBe(false);
  expect(s.errors()).toEqual([]);
  s.lift();
  s.close();
});

it.each(['down', 'error', 'silent'])('loses no level when the broker is %s', async (state) => {
  const { w } = b;
  const { s } = await overBroker();
  w.provider.broker = state;
  if (state === 'down') for (const socket of w.provider.brokers) socket.close();
  s.hold(33);
  const call = await until(() => b.outputs().find((c) => c.intensity === 33 && !c.via));
  expect(call).toMatchObject({ mode: 'vibrate', ms: 1000, target: '1001' });
  s.lift();
  await until(() => b.stops().some((c) => !c.via));
  expect(s.errors()).toEqual([]);
  s.close();
});

it('sends an HTTP stop when the broker does not answer the stop', async () => {
  const { w } = b;
  const { f } = await overBroker();
  w.provider.broker = 'silent';
  const asked = Date.now();
  expect((await w.call(f.device + '/stop', w.owner, 'POST')).status).toBe(200);
  expect(b.stops().map((c) => c.via)).toContain('broker');
  expect(b.stops().find((c) => !c.via).at - asked).toBeLessThan(500);
});

it('keeps a hold going over HTTP when the broker drops in the middle', async () => {
  const { w } = b;
  const { s } = await overBroker();
  w.provider.broker = 'down';
  for (const socket of w.provider.brokers) socket.close();
  const dropped = Date.now();
  const next = await until(() => b.outputs().find((c) => !c.via && c.at > dropped));
  expect(next.at - dropped).toBeLessThan(1100);
  s.freeze();
  await until(() => s.errors().includes('heartbeat_lost'));
  await sleep(1200);
  expect(w.provider.modes().at(-1)).toBe('stop');
  s.close();
});

it('sends nothing after a stop that arrives in the middle of level changes', async () => {
  const { w } = b;
  const { f, s } = await overBroker();
  s.freeze();
  const changing = rhythm(s, Array.from({ length: 20 }, (_, i) => 20 + i), 50);
  await sleep(420);
  await w.json(f.device + '/stop', w.owner, 'POST');
  const stopped = Date.now();
  await changing;
  await sleep(1200);
  expect(b.outputs().filter((c) => c.at > stopped)).toEqual([]);
  expect(w.provider.modes().at(-1)).toBe('stop');
  s.close();
});

it('does not hold the owner back for long after a flood of stops', async () => {
  const { w } = b;
  const f = await w.linked();
  const jwt = await w.join(f, 'm', grant);
  for (let i = 0; i < 6; i++) await Promise.all(Array.from({ length: 10 }, () => w.json(f.device + '/stop', jwt, 'POST')));
  const asked = Date.now();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 500 });
  expect(b.outputs()[0].at - asked).toBeLessThan(6000);
});

it('does not take up an output again for a level sent right after a restart', async () => {
  const { w } = b;
  const { f, s } = await overBroker();
  s.freeze();
  await w.faults({ set: { dbDelay: 100 } });
  await w.faults({ crash: f.id });
  const restarted = Date.now();
  s.send({ type: 'hold', level: 60 });
  await sleep(1800);
  expect(b.outputs().filter((c) => c.at > restarted)).toEqual([]);
  s.close();
});
