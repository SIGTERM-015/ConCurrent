import { randomBytes } from 'node:crypto';
import { seal } from '../src/credentials';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { base, json64, issuer, publishableKey, startWorker, token, until, uuid } from './worker.mjs';

const owner = token('owner');
const member = token('member');
const policy = {
  view: true,
  vibrate: true,
  sound: false,
  shock: false,
  maxIntensity: 14,
  maxDuration: 5,
  cooldown: 30,
  games: false,
  webhooks: false,
};
let w, db, call, json, fixture, mf;
beforeAll(async () => {
  w = await startWorker();
  ({ db, call, json, fixture, mf } = w);
});
afterAll(() => w?.dispose());

it('rejects invalid signatures, issuer, algorithm, nbf and expiry and caches JWKS', async () => {
  const forged = owner.split('.');
  forged[1] = json64({ iss: issuer, sub: 'other', exp: 9999999999 });
  for (const jwt of [
    'invalid',
    forged.join('.'),
    token('a', { iss: 'other' }),
    token('a', { exp: 1 }),
    token('a', { nbf: 9999999999 }),
    json64({ alg: 'none' }) + '.' + forged[1] + '.x',
  ])
    expect((await call('/spaces', jwt)).status).toBe(401);
  expect((await call('/spaces')).status).toBe(200);
  expect((await call('/spaces')).status).toBe(200);
  expect(w.provider.jwksReads).toBe(1);
});

it('limits members to their space, audits rejected commands and allows an emergency stop during cooldown', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', policy);
  expect((await call(f.device, member, 'PATCH', { name: 'forbidden' })).status).toBe(404);
  const command = { mode: 'shock', intensity: 88, durationMs: 9000 };
  expect(await json(f.device + '/commands', member, 'POST', command, 403)).toEqual({ error: 'mode_denied' });
  command.mode = 'vibrate';
  const state = await json(f.device + '/commands', member, 'POST', command);
  expect(state).toMatchObject({ requestedLevel: 14, acknowledgedLevel: 14, simulated: true });
  expect(await json(f.device + '/commands', member, 'POST', command, 403)).toEqual({ error: 'cooldown' });
  expect(await json(f.device + '/stop', member, 'POST')).toMatchObject({
    acknowledgedLevel: 0,
    requestedLevel: 0,
  });
  const rows = await db
    .prepare('SELECT command,outcome FROM audit_log WHERE deviceId=? ORDER BY id')
    .bind(f.id)
    .all();
  expect(rows.results.map((r) => [JSON.parse(r.command), r.outcome])).toEqual([
    [{ mode: 'shock', intensity: 88, durationMs: 9000 }, 'mode_denied'],
    // Cut by the stop.
    [{ mode: 'vibrate', intensity: 14, durationMs: expect.any(Number) }, 'simulated'],
    [{ mode: 'vibrate', intensity: 88, durationMs: 9000 }, 'cooldown'],
    [{ mode: 'stop' }, 'stopped'],
  ]);
  expect(JSON.parse(rows.results[1].command).durationMs).toBeLessThan(5000);
  expect((await call(f.space + '/members/member', owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, member)).status).toBe(404);
});

const as = ({ id }, visitor) => 'cg_' + id + (visitor ? '_' + visitor : '');

it('scopes guest tokens by device and enforces revocation on HTTP and open sockets', async () => {
  const f = await fixture();
  const other = await fixture();
  const grant = { ...policy, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const path = f.space + '/invitations';
  const inv = await json(path, owner, 'POST', { kind: 'guest', devices: [f.id], grant }, 201);
  expect(await json(f.device, as(inv))).toMatchObject({ id: f.id });
  expect((await call(other.device, as(inv))).status).toBe(404);
  const s = await w.live(f, as(inv));
  await until(() => s.last()?.acknowledgedLevel === 0);
  // The local runtime delivers a close late to a client that never said anything.
  s.send({ type: 'release' });
  await until(() => s.frames.length > 1);
  expect((await call(path + '/' + inv.id, owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, as(inv))).status).toBe(401);
  expect(await until(() => s.closed())).toBe(4403);
  expect(s.frames.at(-1)).toEqual({ type: 'access' });
});

it('lets several people in with one public link that does not end, one at a time on the device', async () => {
  const f = await fixture();
  const inv = await json(f.device + '/invitations', owner, 'POST', { kind: 'guest', grant: { ...policy, cooldown: 0 } }, 201);
  const [ana, leo] = [await w.live(f, as(inv, 'ana')), await w.live(f, as(inv, 'leo'))];
  ana.send({ type: 'hold', level: 3 });
  await until(() => leo.last()?.acknowledgedLevel === 3);
  leo.send({ type: 'hold', level: 9 });
  await until(() => leo.frames.some((frame) => frame.error === 'busy'));
  await json(f.space + '/invitations/' + inv.id + '/grant', owner, 'PUT', { ...policy, expiresAt: new Date(Date.now() + 500).toISOString() });
  await until(async () => (await call(f.device, as(inv))).status === 401);
  for (const s of [ana, leo]) {
    s.send({ type: 'hold', level: 3 });
    expect(await until(() => s.closed())).toBe(4403);
  }
  for (const wrong of ['cg_', 'cg_AAAA-AAAA-AAAA', inv.id, 'cg_' + inv.id.toLowerCase(), as(inv, '!')]) expect((await call('/me', wrong)).status).toBe(401);
  const member = await json(f.device + '/invitations', owner, 'POST', { kind: 'member', grant: policy }, 201);
  expect((await call('/me', as(member))).status).toBe(401);
});

it('gives a member link to the first person who accepts it, and to nobody else', async () => {
  const f = await fixture();
  await json(f.space + '/members/owner', owner, 'PATCH', { name: 'Ada' });
  const inv = await json(f.device + '/invitations', owner, 'POST', { kind: 'member', name: 'Vera', grant: policy }, 201);
  expect(inv).toEqual({ id: inv.id, kind: 'member', name: 'Vera', grant: policy, devices: [f.id] });
  expect(inv.id).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  const preview = async () => (await mf.dispatchFetch(base + '/invitations/' + inv.id)).json();
  expect(await preview()).toEqual({ kind: 'member', ownerName: 'Ada', devices: ['Test'], grant: policy, used: false });
  const accept = '/invitations/' + inv.id + '/accept';
  expect(await json(accept, owner, 'POST', undefined, 409)).toEqual({ error: 'own_invitation' });
  const results = await Promise.all(['vera', 'leo'].map(async (id) => [id, (await call(accept, token(id), 'POST')).status]));
  expect(results.map(([, status]) => status).sort()).toEqual([200, 410]);
  const [winner, loser] = results.sort((a, b) => a[1] - b[1]).map(([id]) => token(id));
  expect(await json(accept, winner, 'POST')).toEqual({ deviceIds: [f.id] });
  expect(await json(accept, loser, 'POST', undefined, 410)).toEqual({ error: 'invitation_used' });
  expect(await json(f.device, winner)).toMatchObject({ id: f.id, grant: policy, owner: false });
  expect((await call(f.device, loser)).status).toBe(404);
  expect((await json(f.device + '/members')).find((m) => m.kind === 'member')).toMatchObject({ name: 'Vera' });
  expect(await preview()).toMatchObject({ used: true });
  expect(await json(f.device + '/invitations')).toEqual([]);
});

it('lets the same person open their link twice at once', async () => {
  const f = await fixture();
  const { id } = await json(f.device + '/invitations', owner, 'POST', { kind: 'member', grant: policy }, 201);
  const both = await Promise.all([1, 2, 3].map(() => call('/invitations/' + id + '/accept', member, 'POST')));
  expect(both.map((r) => r.status)).toEqual([200, 200, 200]);
});

it('shows the owner the links still in use, changes what they allow and takes them back', async () => {
  const f = await fixture();
  const path = f.device + '/invitations';
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const guest = await json(path, owner, 'POST', { kind: 'guest', name: 'Leo', grant: { ...policy, expiresAt } }, 201);
  const fixed = await json(path, owner, 'POST', { kind: 'member', grant: policy }, 201);
  await db.prepare('INSERT INTO invitations(id,spaceId,payload) VALUES (?,?,?)')
    .bind('old-' + f.id, f.space.split('/').pop(), JSON.stringify({ kind: 'guest', devices: [f.id], grant: { ...policy, expiresAt: '2020-01-01T00:00:00Z' } })).run();
  expect(await json(path)).toEqual([fixed, guest]);
  expect((await call(path, as(guest))).status).toBe(404);
  expect((await call(path, member)).status).toBe(404);

  const grantOf = (inv) => f.space + '/invitations/' + inv.id + '/grant';
  const wider = { ...policy, sound: true, expiresAt };
  await json(grantOf(guest), owner, 'PUT', wider);
  expect((await json(f.device, as(guest))).grant).toEqual(wider);
  await json(grantOf(guest), owner, 'PUT', policy);
  expect((await json(f.device, as(guest))).grant).toEqual(policy);
  expect((await call(grantOf(guest), member, 'PUT', wider)).status).toBe(404);
  expect((await call((await fixture()).space + '/invitations/' + guest.id + '/grant', owner, 'PUT', wider)).status).toBe(404);
  await json(grantOf(fixed), owner, 'PUT', { ...policy, maxIntensity: 5 });

  expect((await call(f.space + '/invitations/' + fixed.id, owner, 'DELETE')).status).toBe(204);
  expect((await mf.dispatchFetch(base + '/invitations/' + fixed.id)).status).toBe(404);
  expect((await call('/invitations/' + fixed.id + '/accept', member, 'POST')).status).toBe(404);
  expect(await (await mf.dispatchFetch(base + '/invitations/' + guest.id)).json()).toMatchObject({ kind: 'guest', devices: ['Test'] });
  expect((await call('/invitations/' + guest.id + '/accept', member, 'POST')).status).toBe(404);
  expect((await json(path)).map((i) => i.id)).toEqual([guest.id]);

  const orphan = await json(path, owner, 'POST', { kind: 'member', grant: policy }, 201);
  expect((await call(f.device, owner, 'DELETE')).status).toBe(204);
  expect((await mf.dispatchFetch(base + '/invitations/' + orphan.id)).status).toBe(404);
  expect((await call('/invitations/' + orphan.id + '/accept', member, 'POST')).status).toBe(404);
});

it('publishes the request contracts and both bearer schemes', async () => {
  const res = await mf.dispatchFetch('https://worker.test/openapi.json');
  expect(res.status).toBe(200);
  const doc = await res.json();
  expect(Object.keys(doc.components.securitySchemes)).toEqual([
    'ClerkBearer',
    'GuestToken',
    'DeviceKey',
    'OAuth',
    'LiveProtocol',
  ]);
  expect(
    doc.paths['/api/v1/devices/{deviceId}/commands'].post.requestBody.content['application/json'].schema,
  ).toEqual({ $ref: '#/components/schemas/Command' });
});

it('updates resources and deletes dependent grants with the space', async () => {
  const f = await fixture();
  expect(await json(f.space, owner, 'PATCH', { name: 'Renamed' })).toMatchObject({ name: 'Renamed' });
  expect(await json(f.device, owner, 'PATCH', { name: 'Device B' })).toMatchObject({ name: 'Device B' });
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  expect(await json(f.space + '/members/member', owner, 'PATCH', { name: 'Alias' })).toMatchObject({
    name: 'Alias',
  });
  await json(f.device + '/grants/member', owner, 'PUT', policy);
  expect(await json(f.device + '/grants')).toEqual([{ userId: 'member', grant: policy }]);
  expect(await json(f.device + '/grants/member')).toEqual(policy);
  expect((await call(f.device + '/grants/member', owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, member)).status).toBe(404);
  await json(f.device + '/grants/member', owner, 'PUT', policy);
  expect((await call(f.space, owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, owner)).status).toBe(404);
  expect(await db.prepare('SELECT COUNT(*) AS n FROM grants WHERE deviceId=?').bind(f.id).first('n')).toBe(0);
});

it('discovers spaces, visible devices and effective grants, and scopes aliases to their device', async () => {
  const f = await fixture();
  const spaceId = f.space.split('/').pop();
  const jwt = token('reader');
  await json(f.space + '/members', owner, 'POST', { userId: 'reader' }, 201);
  expect(await json('/devices', jwt)).toEqual([]);
  await json(f.device + '/grants/reader', owner, 'PUT', policy);
  expect(await json('/me', jwt)).toEqual({
    actor: {
      kind: 'member',
      id: 'reader',
      expires: JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).exp * 1000,
    },
    spaces: [{ id: spaceId, name: 'Local', ownerId: 'owner' }],
  });
  const entry = { id: f.id, name: 'Test', kind: 'openshock', spaceId, linked: false, cable: false, shocker: null, online: null, ownerName: null, told: false, takes: null, worn: true, warn: null, paused: false, pausedUntil: null, lastUse: null };
  expect(await json('/devices', jwt)).toEqual([{ ...entry, owner: false, grant: policy }]);
  expect((await json('/devices')).find((d) => d.id === f.id)).toMatchObject({ ...entry, owner: true });
  expect(await json(f.device + '/members')).toEqual([
    { userId: 'owner', name: null, kind: 'owner', told: false, takes: null, reachable: false, grant: expect.objectContaining({ shock: true, maxIntensity: 100 }) },
    { userId: 'reader', name: null, kind: 'member', told: false, takes: null, reachable: false, grant: policy },
  ]);
  expect((await call(f.device + '/members', jwt)).status).toBe(404);
  const { vibrate, sound, shock, ...defaults } = policy;
  const grant = { ...defaults, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const invite = { kind: 'guest', grant };
  expect((await call(f.device + '/invitations', jwt, 'POST', invite)).status).toBe(404);
  expect(
    (await call(f.device + '/invitations', owner, 'POST', { ...invite, devices: ['another'] })).status,
  ).toBe(400);
  const guest = await json(f.device + '/invitations', owner, 'POST', invite, 201);
  expect(await json('/devices', as(guest))).toEqual([
    { ...entry, owner: false, grant: { ...grant, vibrate: false, sound: false, shock: false } },
  ]);
  expect(
    await json(
      f.device + '/commands',
      as(guest),
      'POST',
      { mode: 'shock', durationMs: 500, intensity: 1 },
      403,
    ),
  ).toEqual({ error: 'mode_denied' });
});

it('takes the live token from a header or a subprotocol, never from the address', async () => {
  const f = await fixture();
  const url = base + f.device + '/live';
  for (const [headers, expected] of [
    [{ Authorization: 'Bearer ' + owner, 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.invalid' }, 101],
    [{ Authorization: 'Bearer invalid', 'Sec-WebSocket-Protocol': 'bearer.' + owner }, 401],
    [{ 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + owner }, 101],
    [{ 'Sec-WebSocket-Protocol': 'bearer.invalid' }, 401],
    [{}, 401],
  ]) {
    const res = await mf.dispatchFetch(url + '?access_token=' + owner, { headers: { Upgrade: 'websocket', ...headers } });
    expect(res.status).toBe(expected);
    expect(res.headers.get('sec-websocket-protocol') ?? '').not.toContain('bearer.');
    res.webSocket?.accept();
    res.webSocket?.close(1000);
  }
});

it('serves the public settings of the web client without a token', async () => {
  const res = await mf.dispatchFetch('https://worker.test/config');
  expect(await res.json()).toEqual({ clerkPublishableKey: publishableKey, version: 'dev', channel: 'stable' });
  expect(res.headers.get('cache-control')).toBe('no-store');
});

it('a removed member cannot come back through the link they used', async () => {
  const f = await fixture();
  const jwt = token('ex');
  const { id } = await json(f.device + '/invitations', owner, 'POST', { kind: 'member', grant: { ...policy, shock: true } }, 201);
  expect((await call('/invitations/' + id + '/accept', jwt, 'POST')).status).toBe(200);
  expect((await call(f.space + '/members/ex', owner, 'DELETE')).status).toBe(204);
  expect((await call('/invitations/' + id + '/accept', jwt, 'POST')).status).toBe(410);
  expect((await call(f.device, jwt)).status).toBe(404);
});

it('a link does not undo limits the owner set for that person, and renews access that ended', async () => {
  const f = await fixture();
  const jwt = await w.join(f, 'kept', policy);
  const link = async () => (await json(f.device + '/invitations', owner, 'POST', { kind: 'member', grant: { ...policy, shock: true } }, 201)).id;
  expect((await call('/invitations/' + (await link()) + '/accept', jwt, 'POST')).status).toBe(200);
  expect(await json(f.device + '/grants/kept')).toEqual(policy);
  await json(f.device + '/grants/kept', owner, 'PUT', { ...policy, expiresAt: '2020-01-01T01:00:00+01:00' });
  expect((await call('/invitations/' + (await link()) + '/accept', jwt, 'POST')).status).toBe(200);
  expect(await json(f.device + '/grants/kept')).toEqual({ ...policy, shock: true });
});

it('keeps credentials out of responses, rows, logs and errors, and lets the owner link again when they cannot be read', async () => {
  const f = await fixture('pishock');
  const other = await fixture('openshock');
  const path = f.space + '/connections';
  const [username, apiKey, code] = Array.from({ length: 3 }, () => randomBytes(18).toString('hex'));
  const input = { label: 'House', account: { kind: 'pishock', username, apiKey } };
  expect((await call(path, member)).status).toBe(404);
  const c = await json(path, owner, 'POST', input, 201);
  expect(c).toEqual({ id: expect.any(String), createdAt: expect.any(String), label: 'House', kind: 'pishock', deviceIds: [] });
  const link = { connectionId: c.id, remoteId: 'share:' + code };
  expect(await json(other.device + '/link', owner, 'PUT', link, 400)).toEqual({ error: 'invalid_link' });
  expect(await json(f.device + '/link', owner, 'PUT', { ...link, remoteId: uuid }, 400)).toEqual({ error: 'invalid_link' });
  const device = await json(f.device + '/link', owner, 'PUT', link);
  expect(device).toMatchObject({ linked: true, online: null, owner: true });
  expect(await json(path)).toEqual([{ ...c, deviceIds: [f.id] }]);
  expect(await json(path + '/' + c.id + '/shockers')).toEqual([{ remoteId: 'shocker:1001', name: 'Collar', shared: false, problem: null }]);
  w.provider.refuse = () => 401;
  const refused = await json(path + '/' + c.id + '/shockers', owner, 'GET', undefined, 502);
  expect(refused).toEqual({ error: 'provider_error', detail: 'PiShock authentication failed (HTTP 401)' });
  w.provider.reset();
  const stop = await json(f.device + '/stop', owner, 'POST');
  expect(stop).toMatchObject({ type: 'state', simulated: false, acknowledgedLevel: 0, stopUnconfirmed: false });
  expect(w.provider.modes()).toEqual(['stop']);

  const rows = [
    await db.prepare('SELECT * FROM connections WHERE id=?').bind(c.id).first(),
    await db.prepare('SELECT * FROM device_connections WHERE deviceId=?').bind(f.id).first(),
    (await db.prepare('SELECT * FROM audit_log WHERE deviceId=?').bind(f.id).all()).results,
  ];
  const unreadable = await seal(randomBytes(32).toString('base64'), c.id, JSON.stringify(input.account));
  await db.prepare('UPDATE connections SET ciphertext=? WHERE id=?').bind(unreadable, c.id).run();
  const all = await json('/devices');
  expect(all.find((d) => d.id === f.id)).toMatchObject({ linked: true, online: false });
  const failure = await json(f.device + '/commands', owner, 'POST', { mode: 'vibrate', intensity: 1, durationMs: 1000 }, 503);
  expect(failure).toEqual({ error: 'credentials_unavailable' });
  const invalid = await json(path, owner, 'POST', { ...input, account: { ...input.account, apiKey: [] } }, 400);
  const observable = JSON.stringify([c, device, refused, stop, rows, all, failure, invalid, w.log]);
  for (const secret of [username, apiKey, code]) expect(observable.includes(secret)).toBe(false);
  expect((await call(path + '/' + c.id, owner, 'DELETE')).status).toBe(204);
  expect(await json(path)).toEqual([]);
  expect(await json(f.device)).toMatchObject({ linked: false });
});

it('documents all public operations and their successful responses', async () => {
  const { paths } = await (await mf.dispatchFetch('https://worker.test/openapi.json')).json();
  const expected = {
    '/healthz': 'get:200',
    '/openapi.json': 'get:200',
    '/config': 'get:200',
    '/b/{key}': 'post:200',
    '/devices/{deviceId}/link': 'delete:200 put:200',
    '/spaces/{spaceId}/connections/{connectionId}/shockers': 'get:200',
    '/me': 'delete:204 get:200',
    '/spaces': 'get:200 post:201',
    '/spaces/{spaceId}': 'delete:204 get:200 patch:200',
    '/devices': 'get:200',
    '/spaces/{spaceId}/devices': 'get:200 post:201',
    '/devices/{deviceId}': 'delete:204 get:200 patch:200',
    '/devices/{deviceId}/history': 'get:200',
    '/devices/{deviceId}/members': 'get:200',
    '/devices/{deviceId}/invitations': 'get:200 post:201',
    '/devices/{deviceId}/state': 'get:200',
    '/devices/{deviceId}/commands': 'post:200',
    '/devices/{deviceId}/stop': 'post:200',
    '/oauth/register': 'post:201',
    '/oauth/token': 'post:200',
    '/oauth/revoke': 'post:200',
    '/oauth/request': 'get:200 post:200',
    '/devices/{deviceId}/integrations': 'get:200',
    '/devices/{deviceId}/integrations/{integrationId}': 'delete:204',
    '/devices/{deviceId}/integrations/{integrationId}/grant': 'put:200',
    '/push-key': 'get:200',
    '/push': 'delete:204 put:204',
    '/devices/{deviceId}/told': 'put:204',
    '/devices/{deviceId}/told/{userId}': 'delete:204 put:204',
    '/devices/{deviceId}/keys': 'get:200 post:201',
    '/devices/{deviceId}/keys/{keyId}': 'delete:204',
    '/devices/{deviceId}/keys/self': 'delete:204',
    '/devices/{deviceId}/live': 'get:101',
    '/devices/{deviceId}/cable': 'get:101',
    '/spaces/{spaceId}/members': 'get:200 post:201',
    '/spaces/{spaceId}/members/{userId}': 'delete:204 get:200 patch:200',
    '/devices/{deviceId}/grants': 'get:200',
    '/devices/{deviceId}/grants/{userId}': 'delete:204 get:200 put:200',
    '/spaces/{spaceId}/invitations': 'post:201',
    '/spaces/{spaceId}/invitations/{invitationId}': 'delete:204',
    '/spaces/{spaceId}/invitations/{invitationId}/grant': 'put:200',
    '/invitations/{invitationId}': 'get:200',
    '/invitations/{invitationId}/accept': 'post:200',
    '/spaces/{spaceId}/connections': 'get:200 post:201',
    '/spaces/{spaceId}/connections/{connectionId}': 'delete:204',
    '/devices/{deviceId}/webhooks': 'get:200 post:201',
    '/devices/{deviceId}/webhooks/{webhookId}': 'delete:204 get:200 patch:200',
    '/devices/{deviceId}/webhooks/{webhookId}/secret': 'post:200',
  };
  expect(
    Object.fromEntries(
      Object.entries(paths).map(([path, operations]) => [
        path.replace(/^\/api\/v1/, ''),
        Object.keys(operations)
          .sort()
          .map(
            (method) =>
              method +
              ':' +
              Object.keys(operations[method].responses)
                .filter((s) => s !== 'default')
                .join(','),
          )
          .join(' '),
      ]),
    ),
  ).toEqual(expected);
});

it('lets the owner use shock at full intensity for a long time, and lets a member shock only when granted, clamped to the grant', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  const long = { mode: 'shock', intensity: 100, durationMs: 600_000 };
  expect(await json(f.device + '/commands', owner, 'POST', long)).toMatchObject({
    requestedLevel: 100,
    acknowledgedLevel: 100,
  });
  await json(f.device + '/stop', owner, 'POST');
  await json(f.device + '/grants/member', owner, 'PUT', { ...policy, cooldown: 0 });
  const attempt = { mode: 'shock', intensity: 90, durationMs: 4000 };
  expect(await json(f.device + '/commands', member, 'POST', attempt, 403)).toEqual({ error: 'mode_denied' });
  await json(f.device + '/grants/member', owner, 'PUT', { ...policy, cooldown: 0, shock: true });
  expect(await json(f.device + '/commands', member, 'POST', attempt)).toMatchObject({
    requestedLevel: 14,
    acknowledgedLevel: 14,
  });
  const rows = await db
    .prepare('SELECT command,outcome FROM audit_log WHERE deviceId=? ORDER BY id')
    .bind(f.id)
    .all();
  expect(rows.results.map((r) => [JSON.parse(r.command).mode, JSON.parse(r.command).intensity, r.outcome])).toEqual([
    ['shock', 100, 'simulated'],
    ['stop', undefined, 'stopped'],
    ['shock', 90, 'mode_denied'],
    ['shock', 14, 'simulated'],
  ]);
});
