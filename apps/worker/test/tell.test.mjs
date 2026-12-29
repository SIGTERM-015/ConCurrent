import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { grant, setup, sleep, token, until } from './faults.mjs';

const owner = token('owner');
const b = setup();
let w, json, call, provider, f, vera;
beforeAll(() => void ({ w, json, call, provider } = b));
beforeEach(async () => {
  await w.db.prepare('DELETE FROM pushes').run();
  f = await w.fixture();
  vera = await w.join(f, 'vera', grant);
  await json(f.device, owner, 'PATCH', { worn: false });
  provider.reset();
});

/** A browser: what it gives to the server, and how it opens what comes. */
function browser(name, language = 'es') {
  const ecdh = createECDH('prime256v1');
  const mine = ecdh.generateKeys();
  const auth = randomBytes(16);
  const hkdf = (salt, key, info, size) => Buffer.from(hkdfSync('sha256', key, salt, info, size));
  return {
    subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, keys: { p256dh: mine.toString('base64url'), auth: auth.toString('base64url') }, language },
    open({ body, encoding }) {
      expect(encoding).toBe('aes128gcm');
      const salt = body.subarray(0, 16), length = body[20], sender = body.subarray(21, 21 + length), data = body.subarray(21 + length);
      const secret = hkdf(auth, ecdh.computeSecret(sender), Buffer.concat([Buffer.from('WebPush: info\0'), mine, sender]), 32);
      const open = createDecipheriv('aes-128-gcm', hkdf(salt, secret, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, secret, 'Content-Encoding: nonce\0', 12));
      open.setAuthTag(data.subarray(-16));
      const text = Buffer.concat([open.update(data.subarray(0, -16)), open.final()]);
      expect(text.at(-1)).toBe(2);
      return JSON.parse(text.subarray(0, -1).toString());
    },
  };
}
const take = (who, b) => json('/push', who, 'PUT', b.subscription, 204);
const choose = (id = 'vera', method = 'PUT') => json(f.device + '/told/' + id, owner, method, undefined, 204);
const answer = (takes, who = vera) => json(f.device + '/told', who, 'PUT', { takes }, 204);
const wear = (worn = true) => json(f.device, owner, 'PATCH', { worn });
const member = async (id) => {
  const { devices, ...who } = (await json(f.space + '/people')).find((m) => m.userId === id);
  return { ...who, ...devices[0] };
};

it('tells whom the owner chose, in their language, and nobody else', async () => {
  const leo = await w.join(f, 'leo', grant);
  const [phone, laptop, other] = [browser('phone'), browser('laptop', 'en'), browser('leo')];
  await take(vera, phone);
  await take(vera, laptop);
  await take(leo, other);
  await json(f.space + '/members/owner', owner, 'PATCH', { name: 'Ada' });
  expect(await member('vera')).toMatchObject({ told: false, reachable: true });
  await wear();
  await sleep(200);
  expect(provider.pushes).toEqual([]);
  await wear(false);
  await choose();
  expect(await member('vera')).toMatchObject({ told: true, takes: null, reachable: true });
  // Not before they answer.
  await wear();
  await sleep(200);
  expect(provider.pushes).toEqual([]);
  await wear(false);
  await answer(true);
  expect(await json(f.device, vera)).toMatchObject({ told: true, owner: false });
  expect((await json('/devices', vera)).find((d) => d.id === f.id)).toMatchObject({ told: true });
  expect(await json(f.device, leo)).toMatchObject({ told: false });
  await wear();
  await until(() => provider.pushes.length === 2);
  const at = (name) => provider.pushes.find((p) => p.path.endsWith(name));
  expect(phone.open(at('phone'))).toEqual({ title: 'Ada se lo ha puesto', body: 'Test', tag: 'on-' + f.id });
  expect(laptop.open(at('laptop'))).toEqual({ title: 'Ada put it on', body: 'Test', tag: 'on-' + f.id });
  // Saying it again is not putting it on.
  await wear();
  await wear(false);
  await sleep(200);
  expect(provider.pushes.length).toBe(2);
});

it('does not tell who could not use it, nor who left or was taken off the list', async () => {
  await take(vera, browser('phone'));
  await choose();
  await answer(true);
  const quiet = async () => {
    await wear();
    await sleep(150);
    expect(provider.pushes).toEqual([]);
    await wear(false);
  };
  await json(f.device + '/grants/vera', owner, 'PUT', { ...grant, paused: true });
  await quiet();
  await json(f.device + '/grants/vera', owner, 'PUT', { ...grant, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await quiet();
  await json(f.device + '/grants/vera', owner, 'PUT', grant);
  await json('/people/vera', owner, 'PATCH', { paused: true }, 204);
  await quiet();
  await json('/people/vera', owner, 'PATCH', { paused: false }, 204);
  await json(f.device, owner, 'PATCH', { paused: true });
  await quiet();
  await json(f.device, owner, 'PATCH', { paused: false });
  // Changing the permission kept the choice.
  expect(await member('vera')).toMatchObject({ told: true });
  await choose('vera', 'DELETE');
  await quiet();
  await choose();
  await json(f.space + '/members/vera', owner, 'DELETE', undefined, 204);
  await quiet();
});

it('keeps to what each person may do', async () => {
  const phone = browser('phone');
  expect((await call(f.device + '/told/vera', vera, 'PUT')).status).toBe(404);
  expect((await call(f.device + '/told/nobody', owner, 'PUT')).status).toBe(404);
  for (const bad of [{ endpoint: 'https://example.com/x' }, { language: 'fr' }, { keys: { p256dh: 'x', auth: 'y' } }])
    expect((await call('/push', vera, 'PUT', { ...phone.subscription, ...bad })).status).toBe(400);
  await take(vera, phone);
  await choose();
  // Nobody takes away the notifications of another, but a browser goes to whoever signs in on it.
  await json('/push', owner, 'DELETE', { endpoint: phone.subscription.endpoint }, 204);
  expect(await member('vera')).toMatchObject({ reachable: true });
  await take(owner, phone);
  expect(await member('vera')).toMatchObject({ reachable: false });
  await take(vera, phone);
  await json('/push', vera, 'DELETE', { endpoint: phone.subscription.endpoint }, 204);
  expect(await member('vera')).toMatchObject({ reachable: false });
});

it('forgets a browser that gave its address up, and keeps ten at most', async () => {
  await choose();
  await answer(true);
  for (let i = 0; i < 12; i++) await take(vera, browser('n' + i));
  provider.pushStatus = 410;
  await wear();
  await until(() => provider.pushes.length === 10);
  expect(provider.pushes.map((p) => p.path.split('/').at(-1)).sort()).not.toContain('n0');
  await sleep(200);
  expect(await member('vera')).toMatchObject({ reachable: false });
});

it('keeps what each person answers, and asks again who said no when the owner chooses them again', async () => {
  await take(vera, browser('phone'));
  expect((await call(f.device + '/told', vera, 'PUT', { takes: true })).status).toBe(404);
  await choose();
  await answer(false);
  expect(await member('vera')).toMatchObject({ told: true, takes: false });
  expect(await json(f.device, vera)).toMatchObject({ told: true, takes: false });
  await wear();
  await sleep(200);
  expect(provider.pushes).toEqual([]);
  await wear(false);
  await choose();
  expect(await json(f.device, vera)).toMatchObject({ told: true, takes: null });
  // They change their mind by themselves, and a yes outlives the owner turning it off for a while.
  await answer(false);
  await answer(true);
  await choose('vera', 'DELETE');
  await choose();
  expect(await member('vera')).toMatchObject({ told: true, takes: true });
  await wear();
  await until(() => provider.pushes.length === 1);
  expect((await call(f.device + '/told', owner, 'PUT', { takes: true })).status).toBe(404);
});

it('lets a person silence one owner for a while and keep hearing from another', async () => {
  const other = await w.fixture();
  await w.join(other, 'vera', grant);
  await take(vera, browser('phone'));
  const both = [f, other];
  for (const { device } of both) {
    await json(device + '/told/vera', owner, 'PUT', undefined, 204);
    await json(device + '/told', vera, 'PUT', { takes: true }, 204);
  }
  const heard = async () => {
    provider.pushes = [];
    for (const { device } of both) await json(device, owner, 'PATCH', { worn: false });
    for (const { device } of both) await json(device, owner, 'PATCH', { worn: true });
    await sleep(300);
    return provider.pushes.length;
  };
  expect(await heard()).toBe(2);
  await answer(false);
  expect(await heard()).toBe(1);
  expect(await json(other.device, vera)).toMatchObject({ takes: true });
  await answer(true);
  expect(await heard()).toBe(2);
});

/** Another device in the same space, off, that vera may use and wants to hear of. */
async function second(name, limits) {
  const { id } = await b.another(f, name, 'openshock');
  const device = '/devices/' + id;
  await json(device + '/grants/vera', owner, 'PUT', grant);
  await json(device + '/told/vera', owner, 'PUT', undefined, 204);
  await json(device + '/told', vera, 'PUT', { takes: true }, 204);
  if (limits) await json(device + '/grants/vera', owner, 'PUT', limits);
  await json(device, owner, 'PATCH', { worn: false });
  return { id, device };
}

it('says once that several were put on, to each person with the ones that they may use now', async () => {
  const leo = await w.join(f, 'leo', grant);
  const [phone, laptop, other] = [browser('phone'), browser('laptop', 'en'), browser('leo')];
  await take(vera, phone);
  await take(vera, laptop);
  await take(leo, other);
  await choose();
  await answer(true);
  await choose('leo');
  await answer(true, leo);
  const collar = await second('Collar');
  const held = await second('Held', { ...grant, paused: true });
  const past = await second('Past', { ...grant, expiresAt: new Date(Date.now() - 1000).toISOString() });
  const quiet = await second('Quiet');
  await json(quiet.device, owner, 'PATCH', { paused: true });
  const already = await second('Already');
  await json(already.device, owner, 'PATCH', { worn: true });
  await until(() => provider.pushes.length === 2);
  provider.reset();
  const on = [f.id, collar.id, held.id, quiet.id, already.id, past.id];
  await json(f.space + '/worn', owner, 'PATCH', { on });
  await until(() => provider.pushes.length === 3);
  await sleep(200);
  expect(provider.pushes).toHaveLength(3);
  const at = (name) => provider.pushes.find((p) => p.path.endsWith(name));
  const space = f.space.split('/').pop();
  expect(phone.open(at('phone'))).toEqual({ title: 'Se los ha puesto', body: 'Test y Collar', tag: 'on-' + space });
  expect(laptop.open(at('laptop'))).toEqual({ title: 'They put them on', body: 'Test and Collar', tag: 'on-' + space });
  expect(other.open(at('leo'))).toEqual({ title: 'Se lo ha puesto', body: 'Test', tag: 'on-' + f.id });
});

it('a message with many long names still fits, and says how many are left', async () => {
  const phone = browser('phone');
  await take(vera, phone);
  await choose();
  await answer(true);
  const more = [];
  for (let i = 0; i < 5; i++) more.push(await second(String(i).repeat(120)));
  provider.reset();
  await json(f.space + '/worn', owner, 'PATCH', { on: [f.id, ...more.map(({ id }) => id)] });
  await until(() => provider.pushes.length === 1);
  expect(phone.open(provider.pushes[0]).body).toBe(`Test, ${'0'.repeat(120)}, ${'1'.repeat(120)} y 3 más`);
});
