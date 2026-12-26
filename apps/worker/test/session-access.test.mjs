import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sleep, startWorker, token, until } from './worker.mjs';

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

it('holds the member to the grant duration without reporting an error', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'short', { ...grant, maxDuration: 2.5 });
  const s = await w.live(f, jwt);
  s.hold(90);
  await until(() => stops().length);
  s.freeze();
  expect(outputs().every((c) => c.intensity === 30)).toBe(true);
  expect(outputs().reduce((sum, c) => sum + c.ms, 0)).toBeLessThanOrEqual(2500);
  expect(outputs()).toHaveLength(3);
  expect(s.errors().filter((e) => e !== 'release_required')).toEqual([]);
  s.close();
});

it('tells a second person the device is busy, and lets the owner take over', async () => {
  const f = await w.linked();
  const [one, two] = [await w.join(f, 'one', grant), await w.join(f, 'other', { ...grant, maxIntensity: 9 })];
  const [a, b, o] = [await w.live(f, one), await w.live(f, two), await w.live(f)];
  a.hold(20);
  await until(() => outputs().length);
  b.hold(9);
  await until(() => b.errors().includes('busy'));
  o.hold(70);
  await until(() => outputs().some((c) => c.intensity === 70));
  const taken = Date.now();
  await sleep(1200);
  expect(after(taken).every((c) => c.intensity === 70)).toBe(true);
  a.lift();
  await sleep(1200);
  expect(after(taken).length).toBeGreaterThan(1);
  for (const s of [a, b, o]) s.close();
});

it('two tabs of one member share one time limit', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'tabs', { ...grant, maxDuration: 2 });
  const [a, b] = [await w.live(f, jwt), await w.live(f, jwt)];
  a.hold(10);
  await sleep(1200);
  b.hold(10);
  await sleep(2500);
  expect(outputs().at(-1).at - outputs()[0].at).toBeLessThan(2100);
  a.close();
  b.close();
});

it.each([
  ['removed', (f) => w.call(f.space + '/members/gone', w.owner, 'DELETE')],
  ['denied the mode', (f) => w.call(f.device + '/grants/gone', w.owner, 'PUT', { ...grant, vibrate: false })],
])('ends a running one-shot when the member is %s', async (_, revoke) => {
  const f = await w.linked();
  const jwt = await w.join(f, 'gone', grant);
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 30_000 });
  await revoke(f);
  const revoked = Date.now();
  await until(() => stops().length);
  expect(stops()[0].at - revoked).toBeLessThan(1200);
  expect(after(revoked)).toEqual([]);
});

it('keeps a hold alive across a token refresh, and refuses a token of someone else', async () => {
  const f = await w.linked();
  const soon = () => token('owner', { exp: Math.floor(Date.now() / 1000) + 3 });
  const s = await w.live(f, soon());
  s.hold(20);
  await until(() => outputs().length);
  s.send({ type: 'auth', token: token('owner') });
  await until(() => outputs().length === 5, 7000);
  expect(s.closed()).toBeUndefined();
  s.lift();
  s.send({ type: 'auth', token: token('intruder') });
  expect(await until(() => s.closed())).toBe(4401);
});

it('ends a hold when its token expires, with a code the client can tell apart', async () => {
  const f = await w.linked();
  const s = await w.live(f, token('owner', { exp: Math.floor(Date.now() / 1000) + 2 }));
  s.hold(20);
  expect(await until(() => s.closed())).toBe(4401);
  s.freeze();
  // A pulse answered after the expiry closes the socket first, and the stop follows.
  await until(() => w.provider.modes().at(-1) === 'stop', 1500);
});

it('does not cut an owner one-shot when the token that started it expires', async () => {
  const f = await w.linked();
  const jwt = token('owner', { exp: Math.floor(Date.now() / 1000) + 2 });
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 4500 });
  await until(() => stops().length, 7000);
  expect(outputs()).toHaveLength(5);
});

it('someone allowed to send but not to watch can still stop', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'blind', { ...grant, view: false });
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 9000 });
  expect(await w.json(f.device + '/stop', jwt, 'POST')).toMatchObject({ acknowledgedLevel: 0 });
});
