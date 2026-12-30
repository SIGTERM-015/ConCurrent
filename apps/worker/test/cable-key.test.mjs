import { beforeAll, expect, it } from 'vitest';
import { cableKey, onlyUsb, phone, plugged } from './cable.mjs';
import { grant, setup, token, until } from './faults.mjs';
import { base, origin, uuid } from './worker.mjs';

const b = setup();
let w;
beforeAll(() => void ({ w } = b));
const upgrade = async (f, headers) => (await w.mf.dispatchFetch(base + f.device + '/cable', { headers: { Upgrade: 'websocket', ...headers } })).status;
const USB = (online) => ({ way: 'usb', online });
const WIFI = { way: 'wifi', online: null };
const bearer = (secret) => ({ Authorization: 'Bearer ' + secret });

it('a cable key adds a way to the hub, the socket of its phone says that the hub is there, and without the key it is gone', async () => {
  const f = await w.linked();
  expect(await w.json(f.device)).toMatchObject({ ways: [WIFI], linked: true, online: null, shocker: 1001 });
  const key = await cableKey(w, f);
  expect(key).toMatchObject({ name: 'Pixel', cable: true, notice: false, shot: null });
  expect(await w.json(f.device + '/keys')).toMatchObject([{ id: key.id, cable: true }]);
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(false), WIFI], linked: true, online: null, shocker: 1001 });

  const page = await w.live(f);
  const cable = await phone(w, f, key.secret);
  await until(() => page.frames.some((x) => x.type === 'access'));
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(true), WIFI], online: true });
  expect((await w.json('/devices')).find(({ id }) => id === f.id)).toMatchObject({ ways: [USB(true), WIFI], online: true });
  expect(page.last()).toMatchObject({ simulated: false });
  // The phone is told to read the device too, now and whenever it changes.
  await until(() => cable.read() === 1);
  await w.json(f.device, w.owner, 'PATCH', { worn: false });
  await until(() => cable.read() === 2);

  page.frames.length = 0;
  cable.ws.close(1000);
  await until(() => page.frames.some((x) => x.type === 'access'));
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(false), WIFI], online: null });

  const again = await phone(w, f, key.secret);
  await w.json(f.device + '/keys/' + key.id, w.owner, 'DELETE', undefined, 204);
  await until(() => again.closed());
  expect(again.closed()).toBe(4403);
  expect(await w.json(f.device)).toMatchObject({ ways: [WIFI], linked: true, online: null });
  expect(await upgrade(f, bearer(key.secret))).toBe(401);
  page.close();
});

it('counts as linked without a provider account, and only while it has a key', async () => {
  const f = await w.fixture('pishock');
  expect(await w.json(f.device)).toMatchObject({ ways: [], linked: false, online: null, shocker: null });
  const key = await cableKey(w, f, 0);
  // An offline way is not the simulator.
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(false)], linked: true, online: false });
  const cable = await phone(w, f, key.secret);
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(true)], linked: true, online: true, shocker: 0 });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).toMatchObject({ simulated: false, acknowledgedLevel: 20, way: 'usb' });
  expect(cable.pulses()).toMatchObject([{ mode: 'vibrate', intensity: 20, ms: 300 }]);
  await w.json(f.device + '/keys/self', key.secret, 'DELETE', undefined, 204);
  expect(await w.json(f.device)).toMatchObject({ ways: [], linked: false, online: null });
});

it('is unlinked and linked again also with a cable key', async () => {
  const f = await w.linked();
  const key = await cableKey(w, f);
  const same = { connectionId: f.connection.split('/').at(-1), remoteId: 'shocker:1001' };
  expect(await w.json(f.device + '/link', w.owner, 'PUT', same)).toMatchObject({ ways: [USB(false), WIFI], shocker: 1001 });
  expect(await w.json(f.device + '/link', w.owner, 'DELETE')).toMatchObject({ ways: [USB(false)], linked: true, shocker: 1001 });
  await phone(w, f, key.secret);
  expect(await w.json(f.device + '/link', w.owner, 'PUT', same)).toMatchObject({ ways: [USB(true), WIFI], shocker: 1001 });
});

it('is one shocker, whichever way: linking it to another one takes away the keys of the one before', async () => {
  const f = await w.linked();
  const [key, second] = [await cableKey(w, f), await cableKey(w, f)];
  const cable = await phone(w, f, key.secret);
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length);
  const other = { connectionId: f.connection.split('/').at(-1), remoteId: 'shocker:1002' };
  expect(await w.json(f.device + '/link', w.owner, 'PUT', other)).toMatchObject({ ways: [WIFI], shocker: 1002 });
  await until(() => cable.closed());
  expect(cable.closed()).toBe(4403);
  expect(cable.orders.at(-1).type).toBe('stop');
  expect(await upgrade(f, bearer(second.secret))).toBe(401);
  expect(s.errors()).toContain('cancelled');
  expect(w.provider.calls.filter((c) => c.mode !== 'stop')).toEqual([]);
  s.close();
});

it.each([
  ['pishock', 'shocker:1001', 1001],
  ['pishock', 'share:AB12', 1003],
  ['openshock', uuid, 12345],
])('takes no key for another shocker than the one of its account (%s, %s)', async (kind, remoteId, number) => {
  const f = await w.linked(kind);
  w.provider.shares = [{ ShareCode: 'AB12', Id: 1003, ClientId: 7, Name: 'Collar', OwnedBy: 'vera', IsV3: true, Paused: false, SharePaused: false, Locked: false }];
  await w.json(f.device + '/link', w.owner, 'PUT', { connectionId: f.connection.split('/').at(-1), remoteId });
  const key = (shocker, status) => w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker } }, status);
  expect(await key(number + 1, 409)).toEqual({ error: 'other_shocker' });
  await key(number, 201);
  // Nobody can say now, so nothing changes.
  if (remoteId !== 'shocker:1001') {
    w.provider.refuse = () => 500;
    expect(await key(number, 502)).toMatchObject({ error: 'provider_error' });
    w.provider.refuse = () => undefined;
  }
  expect(await w.json(f.device + '/keys')).toHaveLength(1);
});

it('gives such a key to the owner only, and for one thing', async () => {
  const f = await w.linked();
  const member = await w.join(f, 'member', grant);
  const cable = { shocker: 420 };
  expect(await w.json(f.device + '/keys', member, 'POST', { name: 'Pixel', cable }, 403)).toEqual({ error: 'owner_required' });
  for (const bad of [{ cable: { shocker: -1 } }, { cable: {} }, { cable: { shocker: 420, password: 'x' } }, { cable, shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } }])
    expect((await w.call(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', ...bad })).status, JSON.stringify(bad)).toBe(400);
  expect(await w.json(f.device)).toMatchObject({ ways: [WIFI] });
});

it('lets the key read the device, put it on, take it off and pause it, and nothing else', async () => {
  const f = await w.linked();
  const { id, secret } = await cableKey(w, f);
  expect(await w.json(f.device, secret)).toMatchObject({ name: 'Test', worn: true, ways: [USB(false), WIFI], shocker: 1001 });
  expect(await w.json(f.device, secret, 'PATCH', { worn: false })).toMatchObject({ worn: false });
  expect(await w.json(f.device, secret, 'PATCH', { worn: true })).toMatchObject({ worn: true });
  const pausedUntil = new Date(Date.now() + 600_000).toISOString();
  expect(await w.json(f.device, secret, 'PATCH', { pausedUntil })).toMatchObject({ paused: true, pausedUntil });
  expect(await w.json(f.device, secret, 'PATCH', { paused: false })).toMatchObject({ paused: false, pausedUntil: null });
  for (const body of [{ name: 'Other' }, { name: 'Other', worn: true }, { warn: 0 }, { warn: null, paused: true }, { ownWarn: false }])
    expect((await w.call(f.device, secret, 'PATCH', body)).status, JSON.stringify(body)).toBe(403);
  expect(await w.json(f.device)).toMatchObject({ name: 'Test', paused: false, warn: null });

  const values = { spaceId: f.space.split('/').pop(), deviceId: f.id, keyId: id };
  const allowed = { 'get /state': 200, 'post /stop': 200, 'get ': 200, 'patch ': 400, 'get /cable': 426 };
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
  const link = await w.invite(f, { kind: 'guest', grant });
  const make = async (input) => (await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Key', ...input }, 201)).secret;
  const plain = await make({});
  const widget = await make({ shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } });
  const notice = await make({ notice: { push: 'https://fcm.googleapis.com/fcm/send/a' } });
  for (const [name, who] of Object.entries({ owner: w.owner, member, guest: 'cg_' + link.code, plain, widget, notice }))
    expect(await upgrade(f, bearer(who)), name).toBe(403);
  expect(await upgrade(other, bearer(secret))).toBe(403);
  for (const headers of [{}, bearer('ck_' + 'x'.repeat(43)), { 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.ck_' + 'x'.repeat(43) }]) expect(await upgrade(f, headers)).toBe(401);
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(false), WIFI] });
});

it('takes the key in the subprotocol too, and never says it back', async () => {
  const f = await w.linked();
  const { secret } = await cableKey(w, f);
  const cable = await phone(w, f, secret, undefined, { 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + secret });
  expect(cable.protocol).toBe('concurrent.v1');
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(true), WIFI] });
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 });
  expect(cable.pulses()).toMatchObject([{ n: 1, intensity: 20 }]);
});

it('a device has several cable keys, and the socket that opened last is the one that counts', async () => {
  const { f, key, cable: mobile } = await onlyUsb(w);
  // What is still running would go on by the other cable.
  const send = async (intensity, status) => {
    const answer = await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity, durationMs: 300 }, status);
    await expect.poll(async () => (await w.json(f.device + '/state')).mode).toBe(null);
    return answer;
  };
  const other = await cableKey(w, f);
  await send(10);
  const computer = await phone(w, f, other.secret);
  await send(20);
  expect(mobile.pulses()).toMatchObject([{ intensity: 10 }]);
  expect(computer.pulses()).toMatchObject([{ n: 1, intensity: 20 }]);
  expect(mobile.closed()).toBeUndefined();
  computer.ws.close(1000);
  await until(() => computer.closed());
  await send(30);
  expect(mobile.pulses()).toMatchObject([{ intensity: 10 }, { intensity: 30 }]);
  expect((await w.json(f.device + '/keys')).filter((k) => k.cable).map(({ id }) => id).sort()).toEqual([key.id, other.id].sort());
  mobile.ws.close(1000);
  await until(() => mobile.closed());
  expect(await send(40, 502)).toEqual({ error: 'send_failed', detail: 'The cable phone is not connected' });
});

it('a key that is given back after a new set-up takes only its own socket with it', async () => {
  const { f, key: old, cable: before } = await onlyUsb(w);
  const pc = await cableKey(w, f);
  const computer = await phone(w, f, pc.secret);
  const next = await cableKey(w, f);
  const now = await phone(w, f, next.secret);
  const s = await w.live(f);
  s.hold(20);
  await until(() => now.pulses().length);
  await w.json(f.device + '/keys/self', old.secret, 'DELETE', undefined, 204);
  await until(() => before.closed());
  expect(before.closed()).toBe(4403);
  expect((await w.call(f.device + '/keys/self', old.secret, 'DELETE')).status).toBe(401);
  // What is running does not notice.
  await until(() => now.pulses().length === 3);
  expect(now.stops()).toEqual([]);
  expect(s.errors()).toEqual([]);
  s.lift();
  await until(() => now.stops().length);
  expect([computer.closed(), now.closed()]).toEqual([undefined, undefined]);
  expect((await w.json(f.device + '/keys')).map(({ id }) => id).sort()).toEqual([pc.id, next.id].sort());
  s.close();
});

it('tells the number of the shocker to its owner only, and a share has none', async () => {
  const f = await w.linked();
  const member = await w.join(f, 'vera', grant);
  const link = await w.invite(f, { kind: 'guest', grant });
  expect(await w.json(f.device)).toMatchObject({ shocker: 1001 });
  expect((await w.json('/devices')).find(({ id }) => id === f.id)).toMatchObject({ shocker: 1001 });
  for (const who of [member, 'cg_' + link.code]) {
    expect(await w.json(f.device, who)).toMatchObject({ shocker: null, ways: [WIFI] });
    expect(await w.json('/devices', who)).toMatchObject([{ id: f.id, shocker: null }]);
  }
  const connectionId = f.connection.split('/').at(-1);
  expect(await w.json(f.device + '/link', w.owner, 'PUT', { connectionId, remoteId: 'share:ABC123' })).toMatchObject({ linked: true, shocker: null });
  const open = await w.linked('openshock');
  expect(await w.json(open.device)).toMatchObject({ linked: true, shocker: null });
  // The account does not say it, and the key does.
  await cableKey(w, open);
  expect(await w.json(open.device)).toMatchObject({ shocker: 12345 });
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

it('gives a key another secret, and the one before opens nothing any more', async () => {
  // Its number was checked when the key was made, so nobody has to be asked, who may be down.
  const f = await w.linked('openshock');
  const [key, other] = [await cableKey(w, f), await cableKey(w, f)];
  w.provider.refuse = () => 500;
  const next = await w.json(`${f.device}/keys/${key.id}/secret`, w.owner, 'POST');
  w.provider.refuse = () => undefined;
  expect(next).toEqual({ ...key, secret: expect.stringMatching(/^ck_[\w-]{43}$/) });
  expect(next.secret).not.toBe(key.secret);
  expect(await upgrade(f, bearer(key.secret))).toBe(401);
  expect((await w.call(f.device, key.secret)).status).toBe(401);
  const cable = await phone(w, f, next.secret);
  expect((await w.json(f.device)).ways[0]).toEqual(USB(true));
  // The ones of the others stay, and none is left behind.
  await w.json(f.device, other.secret);
  expect((await w.json(f.device + '/keys')).map(({ id }) => id).sort()).toEqual([key.id, other.id].sort());
  cable.ws.close(1000);
});

it('closes the socket that was opened with the secret before, and what it played stops', async () => {
  const { f, key, cable } = await onlyUsb(w);
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 5000 });
  await until(() => cable.pulses().length);
  const { secret } = await w.json(`${f.device}/keys/${key.id}/secret`, w.owner, 'POST');
  await until(() => cable.closed());
  // It is no revocation: whoever has the new one goes on.
  expect(cable.closed()).toBe(1000);
  expect(await w.json(f.device)).toMatchObject({ ways: [USB(false)], shocker: 1001 });
  expect(await w.json(f.device + '/state')).toMatchObject({ mode: null });
  const next = await phone(w, f, secret);
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 });
  expect(next.pulses()).toMatchObject([{ intensity: 20 }]);
});

it('gives another secret only to whoever made the key, and only of one for a cable', async () => {
  const f = await w.linked();
  const member = await w.join(f, 'member', grant);
  const key = await cableKey(w, f);
  const again = (id, who, status) => w.json(`${f.device}/keys/${id}/secret`, who, 'POST', undefined, status);
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 500 };
  const button = await w.json(f.device + '/keys', member, 'POST', { name: 'Button', shot }, 201);
  expect(await again(key.id, member, 404)).toEqual({ error: 'key_not_found' });
  expect(await again(button.id, member, 404)).toEqual({ error: 'key_not_found' });
  expect(await again(button.id, w.owner, 404)).toEqual({ error: 'key_not_found' });
  await again(key.id, key.secret, 403);
  await again('self', key.secret, 403);
  await w.json(f.device, key.secret);
  await w.json(`${f.device}/keys/${key.id}`, w.owner, 'DELETE', undefined, 204);
  expect(await again(key.id, w.owner, 404)).toEqual({ error: 'key_not_found' });
});
