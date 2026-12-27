import { createPublicKey, verify } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sleep, startWorker, token, until } from './worker.mjs';

const owner = token('owner');
const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
const push = (name) => 'https://fcm.googleapis.com/fcm/send/' + name;
let w, call, json, provider, f;
beforeAll(async () => {
  w = await startWorker();
  ({ call, json, provider } = w);
});
afterAll(() => w?.dispose());
beforeEach(async () => {
  f = await w.fixture();
  provider.reset();
});
const phone = (name) => json(f.device + '/keys', owner, 'POST', { name: 'Phone', notice: { push: push(name) } }, 201);
const paths = () => provider.pushes.map((p) => p.path.split('/').at(-1)).sort();

it('lets the key of a notification read, pause and take off, and nothing else', async () => {
  const { secret } = await phone('a');
  expect(await json(f.device, secret)).toMatchObject({ name: 'Test', worn: true, paused: false });
  const until = new Date(Date.now() + 600_000).toISOString();
  expect(await json(f.device, secret, 'PATCH', { pausedUntil: until })).toMatchObject({ paused: true, pausedUntil: until });
  expect(await json(f.device, secret, 'PATCH', { paused: false })).toMatchObject({ paused: false, pausedUntil: null });
  expect(await json(f.device, secret, 'PATCH', { worn: false })).toMatchObject({ worn: false });
  for (const [method, path, body] of [
    ['PATCH', f.device, { worn: true }],
    ['PATCH', f.device, { name: 'Other' }],
    ['PATCH', f.device, { name: 'Other', worn: false }],
    ['DELETE', f.device],
    ['GET', f.device + '/keys'],
    ['GET', '/devices'],
    ['GET', '/push-key'],
    ['POST', f.device + '/commands', { mode: 'vibrate', intensity: 10, durationMs: 1000 }],
  ])
    expect((await call(path, secret, method, body)).status, method + ' ' + path).toBe(403);
  expect(await json(f.device)).toMatchObject({ name: 'Test', worn: false });
  const other = await w.fixture();
  expect((await call(other.device, secret)).status).toBe(403);
});

it('gives such a key to the owner only, for an address of a browser only', async () => {
  const member = await w.join(f, 'member', grant);
  const notice = { push: push('a') };
  expect((await call(f.device + '/keys', member, 'POST', { name: 'Phone', notice })).status).toBe(403);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://example.com/x', 'https://fcm.googleapis.com.example.com/x', 'https://evilfcm.googleapis.com/x', 'nonsense'])
    expect((await call(f.device + '/keys', owner, 'POST', { name: 'Phone', notice: { push: bad } })).status, bad).toBe(400);
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 1000 };
  expect((await call(f.device + '/keys', owner, 'POST', { name: 'Phone', shot, notice })).status).toBe(400);
  // A widget's key does not get these rights.
  const widget = await json(f.device + '/keys', owner, 'POST', { name: 'Widget', shot }, 201);
  expect((await call(f.device, widget.secret, 'PATCH', { worn: false })).status).toBe(403);
  expect((await call(f.device, widget.secret)).status).toBe(403);
});

it('tells every phone of a change but the one that made it, with a push signed by this server', async () => {
  const a = await phone('a');
  await phone('b');
  await json(f.device, owner, 'PATCH', { worn: false });
  await until(() => provider.pushes.length === 2);
  expect(paths()).toEqual(['a', 'b']);
  const { publicKey } = await json('/push-key');
  for (const { authorization, body } of provider.pushes) {
    expect(body.length).toBe(0);
    const [, unsigned, signature, key] = /^vapid t=(.+)\.([\w-]+), k=([\w-]+)$/.exec(authorization);
    expect(key).toBe(publicKey);
    const raw = Buffer.from(key, 'base64url');
    const jwk = { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') };
    expect(verify('sha256', Buffer.from(unsigned), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(unsigned.split('.')[1], 'base64url').toString());
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());
  }
  provider.reset();
  await json(f.device, owner, 'PATCH', { worn: true });
  await until(() => provider.pushes.length === 2);
  provider.reset();
  await json(f.device, a.secret, 'PATCH', { worn: false });
  await until(() => provider.pushes.length === 1);
  await sleep(100);
  expect(paths()).toEqual(['b']);
  // The private half is not readable in the database.
  const row = await w.db.prepare('SELECT * FROM push_key').first();
  expect(row.privateKey).not.toContain('kty');
});

it('tells the phone when a pause is over, also after an output and a restart', async () => {
  await phone('a');
  await json(f.device, owner, 'PATCH', { pausedUntil: new Date(Date.now() + 1500).toISOString() });
  await until(() => provider.pushes.length === 1);
  await json(f.device + '/commands', owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 300 });
  // One of them is for the output.
  await until(() => provider.pushes.length === 2);
  await w.faults({ crash: f.id });
  await until(() => provider.pushes.length === 3);
  expect(await json(f.device)).toMatchObject({ paused: false, pausedUntil: null });
});

it('says nothing at the end of a pause that was cut short', async () => {
  await phone('a');
  await json(f.device, owner, 'PATCH', { pausedUntil: new Date(Date.now() + 700).toISOString() });
  await json(f.device, owner, 'PATCH', { paused: false });
  await sleep(1200);
  expect(provider.pushes.length).toBe(2);
});

it('tells the phone when its key is revoked or the device goes, and forgets an address that is over', async () => {
  const a = await phone('a');
  await json(f.device + '/keys/' + a.id, owner, 'DELETE', undefined, 204);
  await until(() => provider.pushes.length === 1);
  expect((await call(f.device, a.secret)).status).toBe(401);

  const b = await phone('b');
  provider.pushStatus = 410;
  await json(f.device, owner, 'PATCH', { worn: false });
  await until(() => provider.pushes.length === 2);
  await sleep(100);
  await json(f.device, owner, 'PATCH', { worn: true });
  await sleep(200);
  expect(provider.pushes.length).toBe(2);
  expect(await json(f.device, b.secret)).toMatchObject({ worn: true });

  provider.pushStatus = 201;
  await phone('c');
  await json(f.device, owner, 'DELETE', undefined, 204);
  await until(() => paths().includes('c'));
});

it('changes the device even if the push service is down', async () => {
  await phone('a');
  provider.pushStatus = 503;
  expect(await json(f.device, owner, 'PATCH', { worn: false })).toMatchObject({ worn: false });
});
