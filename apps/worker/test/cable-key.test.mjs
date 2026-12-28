import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { cableKey, phone, plugged } from './cable.mjs';
import { base, origin, startWorker, token, until } from './worker.mjs';

const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
let w;
beforeAll(async () => void (w = await startWorker()));
afterAll(() => w?.dispose());
beforeEach(() => w.provider.reset());
const upgrade = async (f, headers) => (await w.mf.dispatchFetch(base + f.device + '/cable', { headers: { Upgrade: 'websocket', ...headers } })).status;
const bearer = (secret) => ({ Authorization: 'Bearer ' + secret });

it('a cable key turns the mode on, the socket of its phone says that the hub is there, and without the key it is off', async () => {
  const f = await w.linked();
  expect(await w.json(f.device)).toMatchObject({ cable: false, linked: true, online: null, shocker: 1001 });
  const key = await cableKey(w, f, 420);
  expect(key).toMatchObject({ name: 'Pixel', cable: true, notice: false, shot: null });
  expect(await w.json(f.device + '/keys')).toMatchObject([{ id: key.id, cable: true }]);
  expect(await w.json(f.device)).toMatchObject({ cable: true, linked: true, online: false, shocker: 1001 });

  const page = await w.live(f);
  const cable = await phone(w, f, key.secret);
  await until(() => page.frames.some((x) => x.type === 'access'));
  expect(await w.json(f.device)).toMatchObject({ cable: true, online: true });
  expect((await w.json('/devices')).find(({ id }) => id === f.id)).toMatchObject({ cable: true, online: true });
  expect(page.last()).toMatchObject({ simulated: false });
  // The phone is told to read the device too, now and whenever it changes.
  await until(() => cable.read() === 1);
  await w.json(f.device, w.owner, 'PATCH', { worn: false });
  await until(() => cable.read() === 2);

  page.frames.length = 0;
  cable.ws.close(1000);
  await until(() => page.frames.some((x) => x.type === 'access'));
  expect(await w.json(f.device)).toMatchObject({ cable: true, online: false });

  const again = await phone(w, f, key.secret);
  await w.json(f.device + '/keys/' + key.id, w.owner, 'DELETE', undefined, 204);
  await until(() => again.closed());
  expect(again.closed()).toBe(4403);
  expect(await w.json(f.device)).toMatchObject({ cable: false, linked: true, online: null });
  expect(await upgrade(f, bearer(key.secret))).toBe(401);
  page.close();
});

it('counts as linked without a provider account, and only while the mode is on', async () => {
  const f = await w.fixture('pishock');
  expect(await w.json(f.device)).toMatchObject({ cable: false, linked: false, online: null, shocker: null });
  const key = await cableKey(w, f, 0);
  const cable = await phone(w, f, key.secret);
  expect(await w.json(f.device)).toMatchObject({ cable: true, linked: true, online: true, shocker: null });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).toMatchObject({ simulated: false, acknowledgedLevel: 20 });
  expect(cable.pulses()).toMatchObject([{ mode: 'vibrate', intensity: 20, ms: 300 }]);
  await w.json(f.device + '/keys/self', key.secret, 'DELETE', undefined, 204);
  expect(await w.json(f.device)).toMatchObject({ cable: false, linked: false, online: null });
});

it('is not linked to another shocker while the phone goes on with the one it has', async () => {
  const f = await w.linked();
  const key = await cableKey(w, f);
  const connectionId = f.connection.split('/').at(-1);
  const other = { connectionId, remoteId: 'shocker:1002' };
  expect(await w.json(f.device + '/link', w.owner, 'PUT', other, 409)).toEqual({ error: 'cable_mode' });
  expect(await w.json(f.device)).toMatchObject({ cable: true, shocker: 1001 });
  await w.json(f.device + '/keys/' + key.id, w.owner, 'DELETE', undefined, 204);
  expect(await w.json(f.device + '/link', w.owner, 'PUT', other)).toMatchObject({ cable: false, shocker: 1002 });
});

it('gives such a key to the owner only, and for one thing', async () => {
  const f = await w.linked();
  const member = await w.join(f, 'member', grant);
  const cable = { shocker: 420 };
  expect(await w.json(f.device + '/keys', member, 'POST', { name: 'Pixel', cable }, 403)).toEqual({ error: 'owner_required' });
  for (const bad of [{ cable: { shocker: -1 } }, { cable: {} }, { cable: { shocker: 420, password: 'x' } }, { cable, shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } }])
    expect((await w.call(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', ...bad })).status, JSON.stringify(bad)).toBe(400);
  expect(await w.json(f.device)).toMatchObject({ cable: false });
});

it('lets the key read the device, put it on, take it off and pause it, and nothing else', async () => {
  const f = await w.linked();
  const { id, secret } = await cableKey(w, f);
  expect(await w.json(f.device, secret)).toMatchObject({ name: 'Test', worn: true, cable: true, shocker: 1001 });
  expect(await w.json(f.device, secret, 'PATCH', { worn: false })).toMatchObject({ worn: false });
  expect(await w.json(f.device, secret, 'PATCH', { worn: true })).toMatchObject({ worn: true });
  const pausedUntil = new Date(Date.now() + 600_000).toISOString();
  expect(await w.json(f.device, secret, 'PATCH', { pausedUntil })).toMatchObject({ paused: true, pausedUntil });
  expect(await w.json(f.device, secret, 'PATCH', { paused: false })).toMatchObject({ paused: false, pausedUntil: null });
  for (const body of [{ name: 'Other' }, { name: 'Other', worn: true }, { warn: 0 }, { warn: null, paused: true }])
    expect((await w.call(f.device, secret, 'PATCH', body)).status, JSON.stringify(body)).toBe(403);
  expect(await w.json(f.device)).toMatchObject({ name: 'Test', paused: false, warn: null });

  const values = { spaceId: f.space.split('/').pop(), deviceId: f.id, keyId: id };
  const allowed = { 'get /state': 200, 'post /stop': 502, 'get ': 200, 'patch ': 400, 'get /cable': 426 };
  const { paths } = await (await w.mf.dispatchFetch(origin + '/openapi.json')).json();
  let refused = 0;
  for (const [template, operations] of Object.entries(paths)) {
    if (!template.startsWith('/api/v1/') || template.endsWith('/keys/self')) continue;
    const path = template.slice('/api/v1'.length);
    for (const method of Object.keys(operations)) {
      // Public, so no key is asked for.
      if (!operations[method].security) continue;
      const expected = path.startsWith('/devices/{deviceId}') ? allowed[method + ' ' + path.slice('/devices/{deviceId}'.length)] : undefined;
      const response = await w.call(path.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? 'x'), secret, method.toUpperCase(), ['get', 'delete'].includes(method) ? undefined : {});
      expect(response.status, method + ' ' + path).toBe(expected ?? 403);
      if (!expected) refused++;
    }
  }
  expect(refused).toBeGreaterThan(25);
  for (const command of [{ mode: 'vibrate', intensity: 10, durationMs: 300 }, { mode: 'stop' }])
    expect((await w.call(f.device + '/commands', secret, 'POST', command)).status).toBe(403);
  expect((await w.mf.dispatchFetch(origin + '/b/' + secret, { method: 'POST' })).status).toBe(403);
  const live = { Upgrade: 'websocket', ...bearer(secret) };
  expect((await w.mf.dispatchFetch(base + f.device + '/live', { headers: live })).status).toBe(403);
  expect((await w.mf.dispatchFetch(origin + '/mcp', { method: 'POST', headers: bearer(secret), body: '{}' })).status).toBe(401);
  expect(await w.json(f.device + '/keys')).toHaveLength(1);
});

it('lets nobody else take the orders', async () => {
  const f = await w.linked();
  const other = await w.linked();
  const { secret } = await cableKey(w, f);
  const member = await w.join(f, 'member', grant);
  const link = await w.json(f.device + '/invitations', w.owner, 'POST', { kind: 'guest', grant }, 201);
  const make = async (input) => (await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Key', ...input }, 201)).secret;
  const plain = await make({});
  const widget = await make({ shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } });
  const notice = await make({ notice: { push: 'https://fcm.googleapis.com/fcm/send/a' } });
  for (const [name, who] of Object.entries({ owner: w.owner, member, guest: 'cg_' + link.id, plain, widget, notice }))
    expect(await upgrade(f, bearer(who)), name).toBe(403);
  expect(await upgrade(other, bearer(secret))).toBe(403);
  for (const headers of [{}, bearer('ck_' + 'x'.repeat(43)), { 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + secret }]) expect(await upgrade(f, headers)).toBe(401);
  expect(await w.json(f.device)).toMatchObject({ online: false });
});

it('a second phone replaces the first, and the other keys stay', async () => {
  const { f, key, cable: first } = await plugged(w);
  const widget = await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Widget' }, 201);
  const next = await cableKey(w, f);
  await until(() => first.closed());
  expect(first.closed()).toBe(4403);
  expect(await upgrade(f, bearer(key.secret))).toBe(401);
  expect(await w.json(f.device)).toMatchObject({ cable: true, online: false });
  const second = await phone(w, f, next.secret);
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 });
  expect(second.pulses()).toMatchObject([{ n: 1, intensity: 20 }]);
  expect(first.pulses()).toEqual([]);
  expect((await w.json(f.device + '/keys')).map(({ id }) => id).sort()).toEqual([widget.id, next.id].sort());
  // Several at once leave one, and it works.
  const many = await Promise.all([1, 2, 3, 4].map(() => cableKey(w, f)));
  const kept = (await w.json(f.device + '/keys')).filter((k) => k.cable);
  expect(kept).toHaveLength(1);
  await phone(w, f, many.find(({ id }) => id === kept[0].id).secret);
  expect(await w.json(f.device)).toMatchObject({ online: true });
});

it('tells the number of the shocker to its owner only, and a share has none', async () => {
  const f = await w.linked();
  const member = await w.join(f, 'vera', grant);
  const link = await w.json(f.device + '/invitations', w.owner, 'POST', { kind: 'guest', grant }, 201);
  expect(await w.json(f.device)).toMatchObject({ shocker: 1001 });
  expect((await w.json('/devices')).find(({ id }) => id === f.id)).toMatchObject({ shocker: 1001 });
  for (const who of [member, 'cg_' + link.id]) {
    expect(await w.json(f.device, who)).toMatchObject({ shocker: null, cable: false });
    expect(await w.json('/devices', who)).toMatchObject([{ id: f.id, shocker: null }]);
  }
  const connectionId = f.connection.split('/').at(-1);
  expect(await w.json(f.device + '/link', w.owner, 'PUT', { connectionId, remoteId: 'share:ABC123' })).toMatchObject({ linked: true, shocker: null });
  const open = await w.linked('openshock');
  expect(await w.json(open.device)).toMatchObject({ linked: true, shocker: null });
});

it.each([
  ['its owner revokes the key', (f, key, jwt) => w.call(f.device + '/keys/' + key.id, jwt, 'DELETE')],
  ['the phone gives the key back', (f, key) => w.call(f.device + '/keys/self', key.secret, 'DELETE')],
  ['the device is deleted', (f, _, jwt) => w.call(f.device, jwt, 'DELETE')],
  ['the space is deleted', (f, _, jwt) => w.call(f.space, jwt, 'DELETE')],
  ['the account is deleted', (_, __, jwt) => w.call('/me', jwt, 'DELETE')],
])('when %s, what is running stops and the phone is cut off', async (_, act) => {
  const jwt = token('leaver');
  const space = await w.json('/spaces', jwt, 'POST', { name: 'Local' }, 201);
  const { id } = await w.json('/spaces/' + space.id + '/devices', jwt, 'POST', { name: 'Test', kind: 'pishock' }, 201);
  const f = { device: '/devices/' + id, space: '/spaces/' + space.id };
  const key = await w.json(f.device + '/keys', jwt, 'POST', { name: 'Pixel', cable: { shocker: 420 } }, 201);
  const cable = await phone(w, f, key.secret);
  await w.json(f.device + '/commands', jwt, 'POST', { mode: 'shock', intensity: 20, durationMs: 30_000 });
  expect((await act(f, key, jwt)).status).toBe(204);
  await until(() => cable.closed());
  expect(cable.closed()).toBe(4403);
  expect(cable.orders.at(-1).type).toBe('stop');
  expect(cable.orders.at(-1).came).toBeLessThanOrEqual(cable.closedAt());
  expect(await upgrade(f, bearer(key.secret))).toBe(401);
});
