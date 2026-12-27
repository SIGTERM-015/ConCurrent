import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sleep, startWorker, token, until } from './worker.mjs';

const owner = token('owner');
const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
let w, json, call, provider, f, vera;
beforeAll(async () => {
  w = await startWorker();
  ({ json, call, provider } = w);
});
afterAll(() => w?.dispose());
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
const wear = (worn = true) => json(f.device, owner, 'PATCH', { worn });
const member = async (id) => (await json(f.device + '/members')).find((m) => m.userId === id);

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
  expect(await member('vera')).toMatchObject({ told: true, reachable: true });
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
  for (let i = 0; i < 12; i++) await take(vera, browser('n' + i));
  provider.pushStatus = 410;
  await wear();
  await until(() => provider.pushes.length === 10);
  expect(provider.pushes.map((p) => p.path.split('/').at(-1)).sort()).not.toContain('n0');
  await sleep(200);
  expect(await member('vera')).toMatchObject({ reachable: false });
});
