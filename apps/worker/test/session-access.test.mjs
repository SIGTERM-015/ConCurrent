import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { sleep, startWorker, token, until } from './worker.mjs';

// These run the built Worker in its real runtime, with real timers and a provider that can be slow or refuse.
let w;
beforeAll(async () => {
  w = await startWorker();
});
afterAll(() => w?.dispose());
beforeEach(() => w.provider.reset());
// The stop of a test must not arrive in the next one.
afterEach(() => until(() => [undefined, 'stop'].includes(w.provider.modes().at(-1))));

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
  // Everyone else sees it, and nobody sees themselves as somebody else.
  await until(() => b.last().busy && o.last().busy);
  expect(a.last().busy).toBe(false);
  o.hold(70);
  await until(() => outputs().some((c) => c.intensity === 70));
  await until(() => a.last().busy && !o.last().busy);
  const taken = Date.now();
  await sleep(1200);
  expect(after(taken).every((c) => c.intensity === 70)).toBe(true);
  a.lift();
  await sleep(1200);
  expect(after(taken).length).toBeGreaterThan(1);
  o.lift();
  await until(() => !a.last().busy && !b.last().busy);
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

it('pauses everyone at once, keeps what they may do, and never the owner', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'held', grant);
  const [s, o] = [await w.live(f, jwt), await w.live(f)];
  s.hold(20);
  await until(() => outputs().length);
  const asked = Date.now();
  expect(await w.json(f.device, w.owner, 'PATCH', { paused: true })).toMatchObject({ name: 'Test', paused: true });
  await until(() => s.errors().includes('paused'));
  expect(stops()[0].at - asked).toBeLessThan(500);
  s.lift();
  await until(() => s.frames.some((frame) => frame.type === 'access'));
  expect(s.closed()).toBeUndefined();
  const shot = { mode: 'vibrate', intensity: 10, durationMs: 300 };
  expect(await w.json(f.device + '/commands', jwt, 'POST', shot, 403)).toEqual({ error: 'paused' });
  expect((await w.json(f.device, jwt)).grant).toEqual({ ...grant, paused: true });
  expect(await w.json(f.device + '/grants/held')).toEqual(grant);
  await w.json(f.device + '/stop', jwt, 'POST');
  await w.json(f.device + '/commands', w.owner, 'POST', shot);
  await w.json(f.device, w.owner, 'PATCH', { paused: false });
  await w.json(f.device + '/stop', w.owner, 'POST');
  expect(await w.json(f.device + '/commands', jwt, 'POST', shot)).toMatchObject({ requestedLevel: 10 });
  expect((await w.call(f.device, jwt, 'PATCH', { paused: true })).status).toBe(404);
  expect((await w.call(f.device, w.owner, 'PATCH', {})).status).toBe(400);
  for (const x of [s, o]) x.close();
});

it('lets nobody send while it is not worn, not even the owner, and everybody stop', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'near', grant);
  const o = await w.live(f);
  o.hold(20);
  await until(() => outputs().length);
  const asked = Date.now();
  expect(await w.json(f.device, w.owner, 'PATCH', { worn: false })).toMatchObject({ worn: false, paused: false });
  await until(() => o.errors().includes('not_worn'));
  expect(stops()[0].at - asked).toBeLessThan(500);
  const sent = outputs().length;
  const shot = { mode: 'vibrate', intensity: 10, durationMs: 300 };
  for (const who of [w.owner, jwt]) {
    expect(await w.json(f.device + '/commands', who, 'POST', shot, 409)).toEqual({ error: 'not_worn' });
    await w.json(f.device + '/stop', who, 'POST');
    expect((await w.json(f.device, who)).worn).toBe(false);
  }
  expect(outputs()).toHaveLength(sent);
  expect((await w.call(f.device, jwt, 'PATCH', { worn: true })).status).toBe(404);
  await w.json(f.device, w.owner, 'PATCH', { worn: true });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', shot)).toMatchObject({ requestedLevel: 10 });
  o.close();
});

it('ends a pause by itself, and taking it off ends it too', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'waits', grant);
  const shot = { mode: 'vibrate', intensity: 10, durationMs: 300 };
  const pausedUntil = new Date(Date.now() + 1500).toISOString();
  expect(await w.json(f.device, w.owner, 'PATCH', { pausedUntil })).toMatchObject({ worn: true, paused: true, pausedUntil });
  expect(await w.json(f.device + '/commands', jwt, 'POST', shot, 403)).toEqual({ error: 'paused' });
  await w.json(f.device + '/commands', w.owner, 'POST', shot);
  await w.json(f.device + '/stop', w.owner, 'POST');
  await until(() => Date.now() > Date.parse(pausedUntil), 3000);
  expect(await w.json(f.device, jwt)).toMatchObject({ paused: false, pausedUntil: null, grant });
  await w.json(f.device + '/commands', jwt, 'POST', shot);
  const later = new Date(Date.now() + 600_000).toISOString();
  await w.json(f.device, w.owner, 'PATCH', { pausedUntil: later });
  expect(await w.json(f.device, w.owner, 'PATCH', { worn: false })).toMatchObject({ paused: false, pausedUntil: null });
  // A late tap on a pause does not put it back on, and a pause without an end is for the owner to end.
  expect(await w.json(f.device, w.owner, 'PATCH', { pausedUntil: later })).toMatchObject({ worn: false });
  await w.json(f.device, w.owner, 'PATCH', { paused: true });
  expect(await w.json(f.device, w.owner, 'PATCH', { worn: false })).toMatchObject({ paused: true, pausedUntil: null });
  expect((await w.call(f.device, w.owner, 'PATCH', { paused: false, pausedUntil: later })).status).toBe(400);
});

it('pauses one person and leaves the others alone', async () => {
  const f = await w.linked();
  const [one, two] = [await w.join(f, 'one', grant), await w.join(f, 'other', grant)];
  await w.json(f.device + '/grants/one', w.owner, 'PUT', { ...grant, paused: true });
  const shot = { mode: 'vibrate', intensity: 10, durationMs: 300 };
  expect(await w.json(f.device + '/commands', one, 'POST', shot, 403)).toEqual({ error: 'paused' });
  await w.json(f.device + '/commands', two, 'POST', shot);
});

it('cuts a public link that is taken back without waiting for the next pulse', async () => {
  const f = await w.linked();
  const { id } = await w.json(f.device + '/invitations', w.owner, 'POST', { kind: 'guest', grant }, 201);
  const s = await w.live(f, 'cg_' + id + '_phone');
  s.hold(20);
  await until(() => outputs().length);
  const asked = Date.now();
  expect((await w.call(f.space + '/invitations/' + id, w.owner, 'DELETE')).status).toBe(204);
  expect(await until(() => s.closed())).toBe(4403);
  s.freeze();
  expect(stops()[0].at - asked).toBeLessThan(500);
});

it('lets a hold go on when the grant has no time limit, and not at all when it is 0', async () => {
  const f = await w.linked();
  const jwt = await w.join(f, 'free', { ...grant, maxDuration: null });
  const s = await w.live(f, jwt);
  s.hold(20);
  await until(() => outputs().length >= 4, 7000);
  expect(stops()).toEqual([]);
  s.lift();
  await w.json(f.device + '/grants/free', w.owner, 'PUT', { ...grant, maxDuration: 0 });
  const shot = { mode: 'vibrate', intensity: 10, durationMs: 300 };
  expect((await w.call(f.device + '/commands', jwt, 'POST', shot)).status).toBeGreaterThanOrEqual(400);
  s.close();
});
