import { beforeAll, expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

// These run the built Worker in its real runtime, with real timers and a provider that can be slow or refuse.
const b = setup();
let w;
beforeAll(() => void ({ w } = b));

const { outputs, stops } = b;
const after = (at) => outputs().filter((c) => c.at > at);

it('stops everyone: two people holding, one stop, no more output until both lift', async () => {
  const f = await w.linked();
  const guest = await w.join(f, 'two', grant);
  const [a, b] = [await w.live(f), await w.live(f, guest)];
  b.hold(20);
  await until(() => outputs().length);
  a.hold(50);
  await until(() => outputs().some((c) => c.intensity === 50));
  await w.json(f.device + '/stop', w.owner, 'POST');
  const stopped = Date.now();
  await sleep(1600);
  expect(after(stopped)).toEqual([]);
  expect(a.errors()).toContain('release_required');
  a.lift();
  await sleep(50);
  a.hold(50);
  await until(() => after(stopped).length);
  a.lift();
  a.close();
  b.close();
});

it('a stop also ends a one-shot that arrived during a hold', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(20);
  await until(() => outputs().length);
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 60, durationMs: 20_000 });
  await w.json(f.device + '/stop', w.owner, 'POST');
  const stopped = Date.now();
  await sleep(1600);
  expect(after(stopped)).toEqual([]);
  s.close();
});

it.each([
  ['pishock', 700],
  ['openshock', 380],
])('release overtakes a long drag on %s answering in %i ms', async (kind, delay) => {
  const f = await w.linked(kind);
  w.provider.delay = delay;
  const s = await w.live(f);
  for (let level = 20; level <= 90; level++) {
    s.send({ type: 'hold', level });
    await sleep(12);
  }
  s.send({ type: 'release' });
  const released = Date.now();
  await until(() => stops().length);
  expect(stops()[0].at - released).toBeLessThan(200);
  await sleep(1500);
  expect(after(released)).toEqual([]);
  // The pulse that was still on its way got a stop behind it.
  expect(w.provider.modes().at(-1)).toBe('stop');
  s.close();
});

it('a release that arrives while the hold is still being checked cancels it', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.send({ type: 'hold', level: 30 });
  s.send({ type: 'release' });
  await sleep(1300);
  expect(outputs().length).toBeLessThanOrEqual(1);
  if (outputs().length) expect(w.provider.modes().at(-1)).toBe('stop');
  s.close();
});

it('ends within one pulse when the finger goes silent', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(25);
  await until(() => outputs().length);
  s.freeze();
  const silent = Date.now();
  await until(() => stops().length);
  expect(stops()[0].at - silent).toBeLessThan(1700);
  await sleep(1200);
  expect(after(silent + 1500)).toEqual([]);
  s.close();
});

it.each([
  ['unlinking', (f) => w.call(f.device + '/link', w.owner, 'DELETE'), 200],
  ['deleting the connection', (f) => w.call(f.connection, w.owner, 'DELETE'), 204],
  ['deleting the device', (f) => w.call(f.device, w.owner, 'DELETE'), 204],
  ['deleting the space', (f) => w.call(f.space, w.owner, 'DELETE'), 204],
])('%s stops the real device first', async (_, act, status) => {
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 20, durationMs: 30_000 });
  expect((await act(f)).status).toBe(status);
  const done = Date.now();
  expect(w.provider.modes()).toContain('stop');
  await sleep(1300);
  expect(after(done)).toEqual([]);
});

it('keeps the link when the stop before unlinking is refused, unless forced', async () => {
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 30_000 });
  w.provider.refuse = (c) => (c.mode === 'stop' ? 503 : undefined);
  expect(await w.json(f.device + '/link', w.owner, 'DELETE', undefined, 409)).toEqual({ error: 'stop_unconfirmed' });
  expect(await w.json(f.device, w.owner)).toMatchObject({ linked: true });
  expect(await w.json(f.device + '/link', w.owner, 'DELETE', undefined, 409)).toEqual({ error: 'stop_unconfirmed' });
  expect(await w.json(f.device + '/link?force=true', w.owner, 'DELETE')).toMatchObject({ linked: false });
});

it('retries a refused stop, and says so when none is accepted', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(20);
  await until(() => outputs().length);
  let refusals = 1;
  w.provider.refuse = (c) => (c.mode === 'stop' && refusals-- > 0 ? 429 : undefined);
  s.lift();
  await until(() => stops().length === 2);
  await until(() => s.last().acknowledgedLevel === 0 && !s.last().stopUnconfirmed);
  w.provider.refuse = (c) => (c.mode === 'stop' ? 503 : undefined);
  expect(await w.json(f.device + '/stop', w.owner, 'POST', undefined, 502)).toEqual({
    error: 'stop_failed',
    detail: 'PiShock shocker or share is paused (HTTP 503)',
  });
  // The socket and the HTTP answer are separate channels, so the state can land just after it.
  await until(() => s.last().stopUnconfirmed);
  s.close();
});

it('asks PiShock three times to stop when it limits the requests', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  let refusals = 2;
  w.provider.refuse = (c) => (c.mode === 'stop' && refusals-- > 0 ? 429 : undefined);
  s.lift();
  await until(() => stops().length === 3);
  await until(() => s.last().acknowledgedLevel === 0 && !s.last().stopUnconfirmed);
  expect(stops().map((c) => c.refused)).toEqual([429, 429, undefined]);
  s.close();
});

it('passes the provider reason on when a pulse is refused, and stops', async () => {
  const f = await w.linked();
  w.provider.refuse = (c) => (c.mode === 'stop' ? undefined : 401);
  const s = await w.live(f);
  s.hold(20);
  await until(() => s.frames.some((x) => x.type === 'error'));
  expect(s.frames.find((x) => x.type === 'error')).toEqual({
    type: 'error',
    error: 'send_failed',
    detail: 'PiShock authentication failed (HTTP 401)',
  });
  await sleep(1200);
  expect(outputs()).toHaveLength(1);
  s.close();
});

it('stops again once a pulse that was already on its way has landed', async () => {
  const f = await w.linked();
  w.provider.delay = 600;
  const s = await w.live(f);
  s.hold(20);
  await until(() => outputs().length);
  s.lift();
  await until(() => stops().length === 2);
  expect(stops()[0].at - outputs()[0].at).toBeLessThan(300);
  expect(stops()[1].at - outputs()[0].at).toBeGreaterThanOrEqual(590);
  s.close();
});
