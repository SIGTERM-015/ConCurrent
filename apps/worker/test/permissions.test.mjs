import { beforeAll, beforeEach, expect, it } from 'vitest';
import { cableKey } from './cable.mjs';
import { setup, token, until } from './faults.mjs';
import { base } from './worker.mjs';

// Permissions on two levels: the general one of a person, and those of the devices that have their own.
const owner = token('owner');
const low = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 20, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
const high = { ...low, sound: true, maxIntensity: 80 };
const PAST = '2020-01-01T00:00:00.000Z';
const b = setup();
let w, json, call, a, c, d;
beforeAll(() => void ({ w, json, call } = b));
beforeEach(async () => {
  a = await w.fixture();
  [c, d] = [await b.another(a), await b.another(a, 'Third')];
});
let count = 0;
/** Somebody new, who takes this link. Answers with who they are. */
async function guestOf(input) {
  const id = 'person-' + ++count;
  await take(id, input);
  return { id, jwt: token(id) };
}
const link = (input) => json(a.space + '/invitations', owner, 'POST', { kind: 'member', ...input }, 201);
const take = async (id, input) => json('/invitations/' + (await link(input)).code + '/accept', token(id), 'POST');
const general = (id, grant, status) => json(a.space + '/members/' + id + '/grant', owner, 'PUT', grant, status);
const give = (f, id, grant) => json(f.device + '/grants/' + id, owner, 'PUT', grant);
const change = (f, id, what, status) => json(f.device + '/grants/' + id, owner, 'PATCH', what, status);
const person = async (id) => (await json(a.space + '/people')).find((p) => p.userId === id);
/** What counts on each device, as the owner reads it and as the person does. */
async function on(f, { id, jwt }) {
  const { grant, own } = (await person(id)).devices.find((x) => x.deviceId === f.id) ?? {};
  const seen = await call(f.device, jwt);
  if (seen.status === 200) expect((await seen.json()).grant).toEqual(grant);
  return grant && { ...(own ? { own } : { follows: true }), grant };
}
const vibrate = (f, jwt, intensity = 100) => call(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity, durationMs: 300 });

it('a link gives the general permission to somebody new, and its own to the devices that say so', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id], own: { [c.id]: high } });
  expect(await person(vera.id)).toMatchObject({ grant: low });
  expect(await on(a, vera)).toEqual({ follows: true, grant: low });
  expect(await on(c, vera)).toEqual({ own: true, grant: high });
  expect(await on(d, vera)).toBeUndefined();
  expect((await call(d.device, vera.jwt)).status).toBe(404);
  expect(await (await vibrate(a, vera.jwt)).json()).toMatchObject({ acknowledgedLevel: 20 });
  expect(await (await vibrate(c, vera.jwt)).json()).toMatchObject({ acknowledgedLevel: 80 });
});

it('the general one changes what follows it and nothing else, and ends what is not allowed any more', async () => {
  const vera = await guestOf({ grant: high, devices: [a.id, c.id], own: { [c.id]: high } });
  const [there, here] = [await w.live(a, vera.jwt), await w.live(c, vera.jwt)];
  there.hold(50, 'sound');
  here.hold(50, 'sound');
  await until(() => there.last()?.acknowledgedLevel === 50 && here.last()?.acknowledgedLevel === 50);
  expect(await general(vera.id, low)).toEqual(low);
  await until(() => there.errors().includes('mode_denied'));
  expect(here.errors()).toEqual([]);
  expect(await on(a, vera)).toEqual({ follows: true, grant: low });
  expect(await on(c, vera)).toEqual({ own: true, grant: high });
  expect((await person(vera.id)).grant).toEqual(low);
  for (const s of [there, here]) s.lift(), s.close();
});

it('a device that gets its own stops following, and follows again when the owner says so', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id] });
  expect(await give(a, vera.id, high)).toEqual(high);
  await general(vera.id, { ...low, maxIntensity: 5 });
  expect(await on(a, vera)).toEqual({ own: true, grant: high });
  expect(await change(a, vera.id, { own: false })).toEqual({ ...low, maxIntensity: 5 });
  await general(vera.id, low);
  expect(await on(a, vera)).toEqual({ follows: true, grant: low });
  // Also one that they had not.
  expect(await change(d, vera.id, { own: false })).toEqual(low);
  expect(await on(d, vera)).toEqual({ follows: true, grant: low });
});

it('a pause of one device outlives a change of the general one, its own, and following again', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id] });
  const paused = { ...low, paused: true };
  expect(await change(a, vera.id, { paused: true })).toEqual(paused);
  expect(await on(c, vera)).toEqual({ follows: true, grant: low });
  expect(await (await vibrate(a, vera.jwt)).json()).toEqual({ error: 'paused' });
  await general(vera.id, high);
  expect(await on(a, vera)).toEqual({ follows: true, grant: { ...high, paused: true } });
  expect(await on(c, vera)).toEqual({ follows: true, grant: high });
  await give(a, vera.id, paused);
  expect(await change(a, vera.id, { own: false })).toEqual({ ...high, paused: true });
  // Only this changes, whichever it follows.
  expect(await change(a, vera.id, { paused: false })).toEqual(high);
  await give(a, vera.id, low);
  expect(await change(a, vera.id, { paused: true })).toEqual(paused);
  expect(await on(a, vera)).toEqual({ own: true, grant: paused });
  expect(await change(a, vera.id, { paused: false })).toEqual(low);
  expect(await change(a, vera.id, { own: false, paused: true })).toEqual({ ...high, paused: true });
  expect(await change(a, vera.id, { own: false, paused: false })).toEqual(high);
  // The general pause is over every device that follows, and ending the one of a device does not lift it.
  await change(a, vera.id, { paused: true });
  await general(vera.id, paused);
  expect(await change(a, vera.id, { paused: false })).toEqual(paused);
  await general(vera.id, low);
  expect(await on(a, vera)).toEqual({ follows: true, grant: low });
});

it('refuses what makes no sense, and leaves the grants from before as they were', async () => {
  const jwt = await w.join(a, 'before', low);
  expect(await person('before')).toMatchObject({ grant: null, devices: [{ deviceId: a.id, own: true, grant: low }] });
  expect(await change(a, 'before', { own: false }, 404)).toEqual({ error: 'grant_not_found' });
  expect(await change(d, 'before', { own: false }, 404)).toEqual({ error: 'grant_not_found' });
  expect(await change(d, 'before', { paused: true }, 404)).toEqual({ error: 'grant_not_found' });
  expect((await w.lentTo(a, 'before')).grant).toEqual(low);
  await general('before', high);
  expect((await w.lentTo(a, 'before')).grant).toEqual(low);
  for (const bad of [{}, { own: true }, { paused: 'yes' }, { own: false, grant: high }]) await change(a, 'before', bad, 400);
  expect(await general('nobody', low, 404)).toEqual({ error: 'member_not_found' });
  expect(await general('owner', low, 409)).toEqual({ error: 'owner_membership' });
  expect((await call(a.space + '/members/before/grant', jwt, 'PUT', high)).status).toBe(404);
  expect((await call(a.device + '/grants/before', jwt, 'PATCH', { paused: false })).status).toBe(404);
  const { secret } = await cableKey(w, a);
  expect((await call(a.device + '/grants/before', secret, 'PATCH', { paused: true })).status).toBe(403);
});

it('a webhook has the grant of its device, and follows nothing', async () => {
  const rules = [{ when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 300 } }];
  const hook = await json(a.device + '/webhooks', owner, 'POST', { name: 'Stream', rules, grant: low }, 201);
  const id = 'webhook:' + hook.id;
  expect(await general(id, high, 404)).toEqual({ error: 'member_not_found' });
  await change(a, id, { own: false }, 404);
  await change(c, id, { own: false }, 404);
  await json(a.device + '/webhooks/' + hook.id, owner, 'PATCH', { grant: high });
  expect(await person(id)).toMatchObject({ grant: null, devices: [{ deviceId: a.id, own: true, grant: high }] });
  expect(await change(a, id, { paused: true })).toEqual({ ...high, paused: true });
});

// Links one after another

const soon = () => new Date(Date.now() + 60_000).toISOString();
it('whatever the order of the links, nobody has more on a device than one of them says for it', async () => {
  const mild = { grant: low, devices: [a.id, c.id] };
  const strong = { grant: high, devices: [c.id, d.id] };
  const one = await guestOf(mild);
  await take(one.id, strong);
  expect(await on(a, one)).toEqual({ follows: true, grant: low });
  expect(await on(c, one)).toEqual({ follows: true, grant: low });
  // It does not follow, because the general one says something else.
  expect(await on(d, one)).toEqual({ own: true, grant: high });
  const other = await guestOf(strong);
  await take(other.id, mild);
  expect(await on(a, other)).toEqual({ own: true, grant: low });
  expect(await on(c, other)).toEqual({ follows: true, grant: high });
  expect(await on(d, other)).toEqual({ follows: true, grant: high });
  // The same words again are the general one.
  const same = await guestOf({ grant: low, devices: [a.id] });
  await take(same.id, { grant: low, devices: [c.id] });
  expect(await on(c, same)).toEqual({ follows: true, grant: low });
});

it('a link renews what has ended there, and brings nothing back on a device that it does not name', async () => {
  const vera = await guestOf({ grant: { ...low, expiresAt: soon() }, devices: [a.id, c.id] });
  const over = { ...high, expiresAt: PAST };
  await general(vera.id, over);
  await take(vera.id, { grant: low, devices: [c.id] });
  expect((await person(vera.id)).grant).toEqual(low);
  expect(await on(a, vera)).toEqual({ own: true, grant: over });
  expect((await vibrate(a, vera.jwt)).status).toBe(403);
  expect(await on(c, vera)).toEqual({ follows: true, grant: low });
});

it('only the owner ends a pause: a link does not', async () => {
  const vera = await guestOf({ grant: { ...low, expiresAt: soon() }, devices: [a.id] });
  await change(a, vera.id, { paused: true });
  await general(vera.id, { ...low, expiresAt: PAST });
  await take(vera.id, { grant: high, devices: [a.id] });
  expect(await on(a, vera)).toEqual({ follows: true, grant: { ...high, paused: true } });
  await general(vera.id, { ...high, paused: true });
  await take(vera.id, { grant: high, devices: [c.id] });
  await take(vera.id, { grant: low, devices: [d.id] });
  expect(await on(c, vera)).toEqual({ follows: true, grant: { ...high, paused: true } });
  expect(await on(d, vera)).toEqual({ own: true, grant: { ...low, paused: true } });
});

it('a link that names its own for a device does not touch the one that they have there', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id] });
  await take(vera.id, { grant: low, devices: [a.id, c.id], own: { [a.id]: high, [c.id]: high } });
  expect(await on(a, vera)).toEqual({ follows: true, grant: low });
  expect(await on(c, vera)).toEqual({ own: true, grant: high });
});

// One person, on every device

const everywhere = (id, paused, status = 204, jwt = owner) => json('/people/' + id, jwt, 'PATCH', { paused }, status);
const off = (grant) => ({ ...grant, paused: true });
/** Where they are held back, of these. */
const heldOn = (who, ...some) => Promise.all(some.map(async (f) => (await on(f, who)).grant.paused === true));

it('holds somebody back on every device of the owner at once, and what they are sending stops', async () => {
  const vera = await guestOf({ grant: high, devices: [a.id, c.id], own: { [c.id]: low } });
  const leo = await guestOf({ grant: high, devices: [a.id] });
  // Another space of the same owner.
  const far = await w.fixture();
  await w.join(far, vera.id, high);
  const [here, there, other] = [await w.live(a, vera.jwt), await w.live(far, vera.jwt), await w.live(c, vera.jwt)];
  here.hold(50);
  there.hold(50);
  await until(() => here.last()?.acknowledgedLevel === 50 && there.last()?.acknowledgedLevel === 50);
  expect(await everywhere(vera.id, true)).toBeNull();
  await until(() => here.errors().includes('paused') && there.errors().includes('paused'));
  for (const f of [a, c, far]) expect(await (await vibrate(f, vera.jwt)).json()).toEqual({ error: 'paused' });
  // Their limits stay, and nobody else is held back.
  expect(await on(a, vera)).toEqual({ follows: true, grant: off(high) });
  expect(await on(c, vera)).toEqual({ own: true, grant: off(low) });
  expect((await json('/devices', vera.jwt)).map(({ grant }) => grant.paused)).toEqual([true, true, true]);
  expect(await on(a, leo)).toEqual({ follows: true, grant: high });
  // Again changes nothing.
  await everywhere(vera.id, true);
  await everywhere(vera.id, false);
  expect(await on(a, vera)).toEqual({ follows: true, grant: high });
  expect(await on(c, vera)).toEqual({ own: true, grant: low });
  expect((await w.lentTo(far, vera.id)).grant).toEqual(high);
  for (const s of [here, there, other]) s.lift(), s.close();
});

it('lets somebody on again where they were before, and on all when that was nowhere', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id, d.id], own: { [d.id]: high } });
  await change(a, vera.id, { paused: true });
  await change(d, vera.id, { paused: true });
  await everywhere(vera.id, true);
  expect(await heldOn(vera, a, c, d)).toEqual([true, true, true]);
  await everywhere(vera.id, false);
  expect(await heldOn(vera, a, c, d)).toEqual([true, false, true]);
  // One by one, until there is none left.
  await change(c, vera.id, { paused: true });
  await everywhere(vera.id, false);
  expect([await on(a, vera), await on(c, vera), await on(d, vera)]).toEqual([{ follows: true, grant: low }, { follows: true, grant: low }, { own: true, grant: high }]);
  // The same when it is the general one that holds them back, and one that has ended does not count.
  await give(d, vera.id, { ...high, expiresAt: PAST });
  await general(vera.id, off(low));
  await everywhere(vera.id, true);
  await everywhere(vera.id, false);
  expect(await heldOn(vera, a, c)).toEqual([false, false]);
  expect((await person(vera.id)).grant).toEqual(low);
});

it('whatever somebody gets while they are off does not let them in', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id] });
  await everywhere(vera.id, true);
  await general(vera.id, high);
  expect(await on(a, vera)).toEqual({ follows: true, grant: off(high) });
  // What was read says that they are held back, and is written with the rest.
  await give(a, vera.id, off(low));
  expect(await change(c, vera.id, { own: false })).toEqual(off(high));
  await take(vera.id, { grant: low, devices: [d.id] });
  const far = await w.fixture();
  await w.join(far, vera.id, low);
  for (const f of [a, c, d, far]) expect((await vibrate(f, vera.jwt)).status).toBe(403);
  await everywhere(vera.id, false);
  expect(await heldOn(vera, a, c, d)).toEqual([false, false, false]);
  expect((await vibrate(far, vera.jwt)).status).toBe(200);
});

it.each(['a link', 'the general one', 'its own'])('somebody who was paused one by one on every device stays off with one more, from %s', async (from) => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id] });
  for (const f of [a, c]) await change(f, vera.id, { paused: true });
  if (from === 'a link') await take(vera.id, { grant: high, devices: [d.id] });
  else if (from === 'its own') await give(d, vera.id, high);
  else await change(d, vera.id, { own: false });
  expect(await heldOn(vera, a, c, d)).toEqual([true, true, true]);
  // With one that they could use, the new one is as it says.
  const leo = await guestOf({ grant: low, devices: [a.id, c.id] });
  await change(a, leo.id, { paused: true });
  await take(leo.id, { grant: high, devices: [d.id] });
  expect(await heldOn(leo, a, c, d)).toEqual([true, false, false]);
});

it('renewing what had ended lets nobody in who is off on the rest', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id], own: { [c.id]: high } });
  await general(vera.id, { ...low, expiresAt: PAST });
  await change(c, vera.id, { paused: true });
  await general(vera.id, low);
  expect(await heldOn(vera, a, c)).toEqual([true, true]);
  await everywhere(vera.id, false);
  expect(await heldOn(vera, a, c)).toEqual([false, true]);
  const leo = await guestOf({ grant: low, devices: [a.id, c.id] });
  await give(c, leo.id, { ...high, expiresAt: PAST });
  await change(a, leo.id, { paused: true });
  await give(c, leo.id, high);
  expect(await heldOn(leo, a, c)).toEqual([true, true]);
});

it('one device can be let on alone while they are off', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id], own: { [c.id]: high } });
  await everywhere(vera.id, true);
  // Off once more, there, is what stays of it afterwards.
  await change(c, vera.id, { paused: true });
  expect(await change(a, vera.id, { paused: false })).toEqual(low);
  expect(await heldOn(vera, a, c)).toEqual([false, true]);
  await everywhere(vera.id, true);
  // Also one that they had not.
  expect(await change(d, vera.id, { own: false, paused: false })).toEqual(low);
  expect(await heldOn(vera, a, c, d)).toEqual([true, true, false]);
  await general(vera.id, high);
  expect(await heldOn(vera, a, c, d)).toEqual([true, true, false]);
  expect((await vibrate(a, vera.jwt)).status).toBe(403);
});

it('only the owner of the devices holds somebody back, and only on their own', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id] });
  expect(await everywhere(vera.id, false, 409, vera.jwt)).toEqual({ error: 'owner_membership' });
  expect(await everywhere('owner', true, 404, vera.jwt)).toEqual({ error: 'member_not_found' });
  expect(await everywhere('owner', true, 409)).toEqual({ error: 'owner_membership' });
  expect(await everywhere('nobody', true, 404)).toEqual({ error: 'member_not_found' });
  for (const bad of [{}, { paused: 1 }, { paused: true, grant: high }]) expect((await call('/people/' + vera.id, owner, 'PATCH', bad)).status).toBe(400);
  const key = await w.invite(a, { kind: 'key', grant: low });
  const { secret } = await cableKey(w, c);
  for (const jwt of ['cc_sk_' + key.code, secret]) expect((await call('/people/' + vera.id, jwt, 'PATCH', { paused: true })).status).toBe(403);
  const hook = await json(a.device + '/webhooks', owner, 'POST', { name: 'Stream', rules: [{ when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 300 } }], grant: low }, 201);
  await everywhere('webhook:' + hook.id, true, 404);
  // Somebody else has devices too, and what they say of Vera is only about those.
  const eva = token('eva-' + ++count);
  const { id: space } = await json('/spaces', eva, 'POST', { name: 'Eva' }, 201);
  const { id: device } = await json(`/spaces/${space}/devices`, eva, 'POST', { name: 'Hers', kind: 'pishock' }, 201);
  await json(`/spaces/${space}/members`, eva, 'POST', { userId: vera.id }, 201);
  await json(`/devices/${device}/grants/${vera.id}`, eva, 'PUT', low);
  await everywhere(vera.id, true, 204, eva);
  expect((await vibrate(a, vera.jwt)).status).toBe(200);
  expect((await vibrate({ device: '/devices/' + device }, vera.jwt)).status).toBe(403);
});

// Two at once

it('of an off and an on at once, one counts on every device', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id, d.id], own: { [c.id]: high } });
  for (let i = 0; i < 6; i++) {
    await Promise.all([everywhere(vera.id, i % 2 === 0), everywhere(vera.id, i % 2 !== 0), general(vera.id, { ...low, maxIntensity: 10 + i })]);
    const held = await heldOn(vera, a, c, d);
    expect(new Set(held).size).toBe(1);
  }
});

it('of two changes at once, what counts is one of the two, and what follows is always a copy', async () => {
  const vera = await guestOf({ grant: low, devices: [a.id, c.id, d.id] });
  for (let i = 0; i < 6; i++) {
    const grants = [10, 30, 50].map((maxIntensity) => ({ ...low, maxIntensity: maxIntensity + i }));
    await Promise.all([...grants.map((grant) => general(vera.id, grant)), change(a, vera.id, { paused: i % 2 === 0 }), give(d, vera.id, { ...high, maxIntensity: 90 }), change(d, vera.id, { own: false })]);
    const { grant, devices } = await person(vera.id);
    expect(grants).toContainEqual(grant);
    const at = (f) => devices.find((x) => x.deviceId === f.id);
    expect(at(a)).toMatchObject({ own: false, grant: { ...grant, ...(i % 2 === 0 && { paused: true }) } });
    expect(at(a).grant.paused ?? false).toBe(i % 2 === 0);
    expect(at(c)).toMatchObject({ own: false, grant });
    expect(at(d).grant).toEqual(at(d).own ? { ...high, maxIntensity: 90 } : grant);
  }
});

it('an owner who changes a link while somebody takes it finds one of the two in full', async () => {
  for (let i = 0; i < 6; i++) {
    const { id, code } = await link({ grant: high, devices: [a.id, c.id], own: { [c.id]: high } });
    const who = 'racer-' + i;
    const path = a.space + '/invitations/' + id;
    const [taken, changed] = await Promise.all([call('/invitations/' + code + '/accept', token(who), 'POST'), call(path, owner, 'PUT', { grant: low, own: { [c.id]: { ...low, maxIntensity: 1 } } })]);
    expect(taken.status).toBe(200);
    const got = [a, c].map(async (f) => (await on(f, { id: who, jwt: token(who) })).grant);
    expect(await Promise.all(got), String(changed.status)).toEqual(changed.status === 200 ? [low, { ...low, maxIntensity: 1 }] : [high, high]);
  }
});

// Public links and keys

it.each(['guest', 'key'])('a %s with several devices gets on each one only what that device allows', async (kind) => {
  const closed = { ...low, view: false };
  const until_ = new Date(Date.now() + 1500).toISOString();
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind, grant: low, devices: [a.id, c.id, d.id], own: { [c.id]: { ...high, expiresAt: until_ }, [d.id]: closed } }, 201);
  const jwt = { guest: 'cg_', key: 'cc_sk_' }[kind] + inv.code;
  expect((await json(a.device, jwt)).grant).toEqual(low);
  expect((await json(c.device, jwt)).grant).toEqual({ ...high, expiresAt: until_ });
  expect((await call(d.device, jwt)).status).toBe(404);
  expect((await json('/devices', jwt)).map(({ id, grant }) => [id, grant.maxIntensity]).sort()).toEqual([[a.id, 20], [c.id, 80]].sort());
  expect(await (await vibrate(a, jwt)).json()).toMatchObject({ acknowledgedLevel: 20 });
  expect(await (await vibrate(c, jwt)).json()).toMatchObject({ acknowledgedLevel: 80 });
  const sound = (f) => json(f.device + '/commands', jwt, 'POST', { mode: 'sound', intensity: 9, durationMs: 300 }, 403);
  expect(await sound(a)).toEqual({ error: 'mode_denied' });
  // One device ends before the others.
  await new Promise((resolve) => setTimeout(resolve, 1600));
  expect((await vibrate(c, jwt)).status).toBe(404);
  expect((await json('/devices', jwt)).map(({ id }) => id)).toEqual([a.id]);
  expect((await vibrate(a, jwt)).status).toBe(200);
});

it('a link whose general permission has ended still opens the device that has not, and none after that', async () => {
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind: 'guest', grant: { ...low, expiresAt: new Date(Date.now() + 500).toISOString() }, devices: [a.id, c.id], own: { [c.id]: { ...low, expiresAt: new Date(Date.now() + 1800).toISOString() } } }, 201);
  const jwt = 'cg_' + inv.code;
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect([(await call(a.device, jwt)).status, (await call(c.device, jwt)).status]).toEqual([404, 200]);
  await new Promise((resolve) => setTimeout(resolve, 1300));
  expect([(await call(a.device, jwt)).status, (await call(c.device, jwt)).status]).toEqual([401, 401]);
});

it('says to whoever opens a link what each device allows, by its name', async () => {
  const { code } = await link({ grant: low, devices: [a.id, c.id], own: { [c.id]: high } });
  const preview = async () => (await w.mf.dispatchFetch(base + '/invitations/' + code)).json();
  const shown = await preview();
  expect({ ...shown, devices: shown.devices.sort() }).toEqual({ kind: 'member', ownerName: null, devices: ['Second', 'Test'], grant: low, own: [{ device: 'Second', grant: high }], used: false });
  expect(JSON.stringify(shown)).not.toContain(c.id);
  await json(c.device, owner, 'DELETE', undefined, 204);
  expect(await preview()).toMatchObject({ devices: ['Test'], own: [] });
});

it('holds a link back and lets it on again as it is by then, whatever whoever asks had read', async () => {
  const own = { [c.id]: { ...low, maxIntensity: 5, expiresAt: '2999-01-01T00:00:00.000Z' } };
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind: 'guest', name: 'Party', grant: high, devices: [a.id, c.id], own }, 201);
  const path = a.space + '/invitations/' + inv.id;
  const jwt = 'cg_' + inv.code;
  const s = await w.live(a, jwt);
  s.hold(60);
  await until(() => s.last()?.acknowledgedLevel === 60);
  // Somebody else lowers it, and then a screen that still has the old one turns it off and on.
  await json(path, owner, 'PUT', { grant: { ...high, maxIntensity: 10 }, own });
  const held = { ...inv, grant: { ...high, maxIntensity: 10, paused: true }, own: { [c.id]: { ...own[c.id], paused: true } } };
  expect(await json(path, owner, 'PATCH', { paused: true })).toEqual(held);
  await until(() => s.errors().includes('paused'));
  s.close();
  expect([(await vibrate(a, jwt)).status, (await vibrate(c, jwt)).status]).toEqual([403, 403]);
  const on = { ...inv, grant: { ...high, maxIntensity: 10 }, own };
  expect(await json(path, owner, 'PATCH', { paused: false })).toEqual(on);
  expect(await json(a.space + '/invitations')).toContainEqual(on);
  expect(await (await vibrate(a, jwt)).json()).toMatchObject({ acknowledgedLevel: 10 });
  expect(await (await vibrate(c, jwt)).json()).toMatchObject({ acknowledgedLevel: 5 });
  // Also one from before there were two levels, which says nothing of the others.
  const old = await w.invite(a, { kind: 'key', grant: low });
  expect(await json(a.space + '/invitations/' + old.id, owner, 'PATCH', { paused: true })).toEqual({ ...old, grant: { ...low, paused: true } });

  expect((await call(path, owner, 'PATCH', { paused: true, grant: high })).status).toBe(400);
  expect((await call(path, await w.join(a, 'someone-' + ++count, high), 'PATCH', { paused: true })).status).toBe(404);
  expect((await call((await w.fixture()).space + '/invitations/' + inv.id, owner, 'PATCH', { paused: true })).status).toBe(404);
  await json(path, owner, 'DELETE', undefined, 204);
  expect((await call(path, owner, 'PATCH', { paused: false })).status).toBe(404);
});

it('a link that has ended for some of its devices can still be changed for the others', async () => {
  const soon = new Date(Date.now() + 400).toISOString();
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind: 'guest', grant: { ...low, expiresAt: soon }, devices: [a.id, c.id], own: { [c.id]: high } }, 201);
  const path = a.space + '/invitations/' + inv.id;
  const jwt = 'cg_' + inv.code;
  await until(async () => (await vibrate(a, jwt)).status === 403);
  expect(await (await vibrate(c, jwt)).json()).toMatchObject({ acknowledgedLevel: 80 });
  await json(path, owner, 'PUT', { grant: inv.grant, own: { [c.id]: { ...high, maxIntensity: 5 } } });
  expect(await (await vibrate(c, jwt)).json()).toMatchObject({ acknowledgedLevel: 5 });
  await json(path, owner, 'PATCH', { paused: true });
  expect((await vibrate(c, jwt)).status).toBe(403);
  // A new end in the past is still a mistake.
  expect(await json(path, owner, 'PUT', { grant: { ...low, expiresAt: PAST } }, 400)).toEqual({ error: 'expired' });
});

it('says that somebody took a link instead of revoking it, since that takes nobody out', async () => {
  const inv = await link({ grant: high, devices: [a.id] });
  const quick = token('quick-' + ++count);
  await json('/invitations/' + inv.code + '/accept', quick, 'POST');
  expect(await json(a.space + '/invitations/' + inv.id, owner, 'DELETE', undefined, 409)).toEqual({ error: 'invitation_used' });
  expect(await (await vibrate(a, quick)).json()).toMatchObject({ acknowledgedLevel: 80 });
  // Of two at once, either nobody got in or the owner is told.
  for (let i = 0; i < 5; i++) {
    const one = await link({ grant: high, devices: [a.id] });
    const who = token('race-' + ++count);
    const [took, revoked] = await Promise.all([call('/invitations/' + one.code + '/accept', who, 'POST'), call(a.space + '/invitations/' + one.id, owner, 'DELETE')]);
    expect([[200, 409], [404, 204]]).toContainEqual([took.status, revoked.status]);
    expect((await call(a.device, who)).status).toBe(took.status);
  }
});

it('changes the permissions of a link, on each of its devices', async () => {
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind: 'guest', grant: low, devices: [a.id, c.id], own: { [c.id]: { ...low, maxIntensity: 5 } } }, 201);
  const path = a.space + '/invitations/' + inv.id;
  const jwt = 'cg_' + inv.code;
  const levels = async () => Promise.all([a, c].map(async (f) => (await json(f.device, jwt)).grant.maxIntensity));
  expect(await levels()).toEqual([20, 5]);
  expect(await json(path, owner, 'PUT', { grant: low, own: { [a.id]: { ...low, maxIntensity: 7 } } })).toMatchObject({ grant: low, own: { [a.id]: { ...low, maxIntensity: 7 } } });
  expect(await levels()).toEqual([7, 20]);
  const s = await w.live(a, jwt);
  s.hold(7);
  await until(() => s.last()?.acknowledgedLevel === 7);
  expect(await json(path, owner, 'PUT', { grant: { ...low, vibrate: false } })).toMatchObject({ own: {} });
  await until(() => s.errors().includes('mode_denied'));
  s.close();
  expect(await json(path, owner, 'PUT', { grant: low, own: { [d.id]: low } }, 400)).toEqual({ error: 'invalid_devices' });
  expect(await json(path, owner, 'PUT', { grant: low, own: { [c.id]: { ...low, expiresAt: PAST } } }, 400)).toEqual({ error: 'expired' });
  const member = await w.join(a, 'someone-' + ++count, high);
  expect((await call(path, member, 'PUT', { grant: high })).status).toBe(404);
  expect((await call((await w.fixture()).space + '/invitations/' + inv.id, owner, 'PUT', { grant: high })).status).toBe(404);
  // Revoked, it opens none of them.
  await json(path, owner, 'DELETE', undefined, 204);
  expect([(await call(a.device, jwt)).status, (await call(c.device, jwt)).status]).toEqual([401, 401]);
  expect((await call(path, owner, 'PUT', { grant: high })).status).toBe(404);
});

it('refuses an invitation with a permission for a device that is not in it, or that has ended', async () => {
  const post = (path, input, status = 400) => json(path, owner, 'POST', { kind: 'guest', grant: low, ...input }, status);
  await post(a.space + '/invitations', { devices: [a.id], own: { [c.id]: low } });
  expect(await post(a.space + '/invitations', { devices: [a.id], own: { [a.id]: { ...low, expiresAt: PAST } } })).toEqual({ error: 'expired' });
  const other = await w.fixture();
  expect(await post(a.space + '/invitations', { devices: [a.id, other.id] })).toEqual({ error: 'invalid_devices' });
  expect(await post(a.space + '/invitations', { devices: [a.id], own: { [a.id]: high } }, 201)).toMatchObject({ devices: [a.id], own: { [a.id]: high } });
});

it('an end counts the same whatever the offset it was written with', async () => {
  const at = (hours, offset) => new Date(Date.now() + (hours + offset) * 3_600_000).toISOString().slice(0, 19) + `+${offset}:00`;
  // A link brings back what has ended.
  const past = await w.join(a, 'someone-' + ++count, { ...low, expiresAt: at(-1, 15) });
  const { code } = await link({ grant: high, devices: [a.id] });
  await json('/invitations/' + code + '/accept', past, 'POST');
  expect((await json(a.device, past)).grant).toEqual(high);
  // It is kept and said in UTC.
  const inv = await json(a.space + '/invitations', owner, 'POST', { kind: 'guest', grant: { ...low, expiresAt: at(1, 15) }, devices: [a.id] }, 201);
  expect(inv.grant.expiresAt).toMatch(/Z$/);
});
