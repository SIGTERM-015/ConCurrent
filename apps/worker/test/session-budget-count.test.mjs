import { expect, it } from 'vitest';
import { setup, sleep, until } from './faults.mjs';

// Whoever counts the requests of an account is another object, over the network. Nothing that is felt may depend on it.
const b = setup();
const level = (s, value) => s.send({ type: 'hold', level: value });
let accounts = 0;
/** An account of its own for each test: a device of the one before may still count as in use. */
const account = () => 'account ' + ++accounts;

it.each([
  ['fails', { countFail: true }],
  ['takes two seconds to answer', { countDelay: 2000 }],
])('an output goes on as before, and stops at once, when the count of its account %s', async (_, set) => {
  const { w } = b;
  const f = await w.linked('openshock', account());
  await w.faults({ set });
  const s = await w.live(f);
  const asked = Date.now();
  s.hold(20);
  await until(() => b.outputs().length === 4);
  const at = b.outputs().map((c) => c.at);
  expect(at[0] - asked).toBeLessThan(500);
  expect(Math.max(...at.slice(1).map((t, i) => t - at[i]))).toBeLessThan(1400);
  expect(b.outputs().every((c) => c.ms === 1200)).toBe(true);
  s.lift();
  const lifted = Date.now();
  await until(() => b.stops().length);
  expect(b.stops()[0].at - lifted).toBeLessThan(300);
  expect(s.errors()).toEqual([]);
  s.close();
});

it('makes the pulses of two devices of one account longer, so that they meet with fewer requests, and those of one alone short again', async () => {
  const { w } = b;
  const shared = account();
  const [f, g] = [await w.linked('openshock', shared), await w.linked('openshock', shared)];
  const [s, other] = [await w.live(f), await w.live(g)];
  s.hold(20);
  other.hold(30);
  const mine = () => b.outputs().filter((c) => c.intensity === 20);
  await until(() => mine().filter((c) => c.ms === 1400).length === 2, 8000);
  const [one, two] = mine().filter((c) => c.ms === 1400);
  expect(two.at - one.at).toBeGreaterThan(1300);
  expect(two.at - one.at).toBeLessThan(1600);
  other.lift();
  await until(() => mine().at(-1).ms === 1200, 8000);
  s.lift();
  await until(() => s.last().acknowledgedLevel === 0);
  expect([s.errors(), other.errors()]).toEqual([[], []]);
  for (const one of [s, other]) one.close();
});

it('a stop that OpenShock limits is not asked again, and the one behind a pulse on its way is', async () => {
  const { w } = b;
  const f = await w.linked('openshock', account());
  const s = await w.live(f);
  level(s, 20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  w.provider.refuse = (c) => (c.mode === 'stop' ? 429 : undefined);
  expect(await w.json(f.device + '/stop', w.owner, 'POST', undefined, 502)).toEqual({ error: 'stop_failed', detail: 'OpenShock rate limited (HTTP 429)' });
  await sleep(700);
  expect(b.stops()).toHaveLength(1);
  // Nobody confirmed it, so the next one goes out whoever asks and however often.
  await w.json(f.device + '/stop', w.owner, 'POST', undefined, 502);
  expect(b.stops()).toHaveLength(2);

  w.provider.reset();
  w.provider.delayOf = (c) => (c.mode === 'stop' ? null : { after: 500 });
  s.send({ type: 'release' });
  level(s, 30);
  await until(() => b.outputs().length);
  w.provider.refuse = (c) => (c.mode === 'stop' ? 429 : undefined);
  s.send({ type: 'release' });
  await until(() => s.last().stopUnconfirmed);
  await sleep(700);
  expect(w.provider.modes()).toEqual(['vibrate', 'stop', 'stop']);
  s.close();
});
