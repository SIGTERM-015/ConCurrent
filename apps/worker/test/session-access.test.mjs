import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { grant, setup, sleep, token, until } from './faults.mjs';
import { fire } from './worker.mjs';

// These run the built Worker in its real runtime, with real timers and a provider that can be slow or refuse.
const b = setup();
let w;
beforeAll(() => void ({ w } = b));
// The stop of a test must not arrive in the next one.
afterEach(() => until(() => [undefined, 'stop'].includes(w.provider.modes().at(-1))));

const { outputs, stops } = b;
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

const LONG = { mode: 'vibrate', intensity: 20, durationMs: 15_000 };
const member = async (f) => {
  const jwt = await w.join(f, 'gone', grant);
  return { send: () => w.json(f.device + '/commands', jwt, 'POST', LONG) };
};
const webhook = async (f) => {
  const hook = await w.json(f.device + '/webhooks', w.owner, 'POST', { name: 'Hook', rules: [{ when: [], command: LONG }], grant }, 201);
  return { one: `${f.device}/webhooks/${hook.id}`, send: () => fire(w, hook, {}) };
};
const key = async (f) => {
  const { id, secret } = await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Widget', shot: LONG }, 201);
  return { one: `${f.device}/keys/${id}`, self: () => w.call(f.device + '/keys/self', secret, 'DELETE'), send: () => w.json(f.device + '/commands', secret, 'POST', LONG) };
};
it.each([
  ['a member is removed', member, (f) => w.call(f.space + '/members/gone', w.owner, 'DELETE')],
  ['a member is denied the mode', member, (f) => w.call(f.device + '/grants/gone', w.owner, 'PUT', { ...grant, vibrate: false })],
  ['a webhook is deleted', webhook, (_, { one }) => w.call(one, w.owner, 'DELETE')],
  ['a webhook is denied the mode', webhook, (_, { one }) => w.call(one, w.owner, 'PATCH', { grant: { ...grant, vibrate: false } })],
  ['a key is revoked', key, (_, { one }) => w.call(one, w.owner, 'DELETE')],
  ['a key revokes itself', key, (_, { self }) => self()],
])('ends a running one-shot at once when %s', async (_, make, revoke) => {
  const f = await w.linked();
  const sender = await make(f);
  await sender.send();
  expect(outputs()).toHaveLength(1);
  const revoked = Date.now();
  expect((await revoke(f, sender)).ok).toBe(true);
  await until(() => stops().length);
  // The next pulse, which checks again by itself, is a second after the first.
  expect(stops()[0].at - revoked).toBeLessThan(500);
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

it('refreshes a live socket with a session of the page that opened it only', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.send({ type: 'auth', token: token('owner', { azp: 'https://other-app.example' }) });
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
  expect((await w.lentTo(f, 'held')).grant).toEqual(grant);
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

it('does to a device what the page and the app do without a server', async () => {
  const f = await w.linked();
  const cases = JSON.parse(readFileSync(new URL('../../../packages/core/test/cases/device-change.json', import.meta.url), 'utf8'));
  for (const { name, before, change, after } of cases) {
    const { worn, paused, pausedUntil } = before;
    await w.json(f.device, w.owner, 'PATCH', { worn, paused });
    if (pausedUntil) await w.json(f.device, w.owner, 'PATCH', { pausedUntil });
    expect(await w.json(f.device, w.owner), name).toMatchObject(before);
    expect(await w.json(f.device, w.owner, 'PATCH', change), name).toMatchObject(after);
  }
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
  const { id, code } = await w.invite(f, { kind: 'guest', grant });
  const s = await w.live(f, 'cg_' + code + '_phone');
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

it.each(['pishock', 'openshock'])('a lower limit is felt at once, and not with the next pulse (%s)', async (kind) => {
  const f = await w.linked(kind);
  const jwt = await w.join(f, 'loud', { ...grant, maxIntensity: 80 });
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 80, durationMs: 8000 });
  await until(() => outputs().length === 2, 5000);
  const asked = Date.now();
  await w.json(f.device + '/grants/loud', w.owner, 'PUT', { ...grant, maxIntensity: 5 });
  await until(() => outputs().at(-1).intensity === 5);
  expect(outputs().at(-1).at - asked).toBeLessThan(kind === 'openshock' ? 700 : 400);
  // One that changes nothing for what is playing is no reason to send again.
  const sent = outputs().length;
  await w.json(f.device + '/grants/loud', w.owner, 'PUT', { ...grant, maxIntensity: 5, cooldown: 1 });
  await sleep(100);
  expect(outputs().length).toBeLessThanOrEqual(sent + 1);
  await w.json(f.device + '/stop', w.owner, 'POST');
});
