import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { seal } from '../src/credentials';
import { afterAll, beforeAll, expect, it } from 'vitest';

const base = 'https://worker.test/api/v1';
const runtimeLog = [];
const vendorRequests = [];
class TestLog extends Log {
  log(message) {
    runtimeLog.push(message);
  }
}
const issuer = 'https://identity.test';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256', use: 'sig' };
let mf,
  db,
  jwksReads = 0;
const json64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub, claims = {}) {
  const input =
    json64({ alg: 'RS256', kid: 'local' }) +
    '.' +
    json64({
      iss: issuer,
      sub,
      exp: Math.floor(Date.now() / 1000) + 600,
      ...claims,
    });
  return input + '.' + sign('sha256', Buffer.from(input), keys.privateKey).toString('base64url');
}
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
function call(path, jwt = owner, method = 'GET', body) {
  return mf.dispatchFetch(base + path, {
    method,
    headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function json(path, jwt, method, body, status = 200) {
  const r = await call(path, jwt, method, body);
  const out = await r.json();
  expect(r.status, JSON.stringify(out)).toBe(status);
  return out;
}
async function fixture() {
  const space = await json('/spaces', owner, 'POST', { name: 'Local' }, 201);
  const device = await json(
    '/spaces/' + space.id + '/devices',
    owner,
    'POST',
    { name: 'Test', kind: 'openshock' },
    201,
  );
  return { space: '/spaces/' + space.id, device: '/devices/' + device.id, id: device.id };
}

beforeAll(async () => {
  const bundle = await build({
    entryPoints: ['src/index.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    external: ['cloudflare:workers'],
    target: 'es2022',
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      log: new TestLog(LogLevel.INFO),
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: '2026-12-01',
      d1Databases: ['DB'],
      durableObjects: { SESSIONS: { className: 'DeviceSession', useSQLite: true } },
      bindings: {
        CLERK_ISSUER: issuer,
        CLERK_JWKS_URL: issuer + '/jwks',
        CREDENTIALS_KEY: randomBytes(32).toString('base64'),
        VERSION: 'dev',
        GUEST_TOKEN_SECRET: randomBytes(32).toString('hex'),
      },
      outboundService: async (request) => {
        if (request.url.startsWith('https://do.pishock.com/')) {
          const payload = await request.json();
          vendorRequests.push({ url: request.url, payload });
          return request.url.endsWith('/GetShockerInfo')
            ? Response.json({ online: true })
            : new Response('Operation Attempted.');
        }
        if (request.url !== issuer + '/jwks') throw new Error('Unexpected outbound request');
        jwksReads++;
        return Response.json({ keys: [jwk] });
      },
    }),
  );
  db = await mf.getD1Database('DB');
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(name, directory), 'utf8');
    await db.batch(
      sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
});
afterAll(async () => {
  await mf?.dispose();
});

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
  expect(jwksReads).toBe(1);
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
    [{ mode: 'vibrate', intensity: 14, durationMs: 5000 }, 'simulated'],
    [{ mode: 'vibrate', intensity: 88, durationMs: 9000 }, 'cooldown'],
    [{ mode: 'stop' }, 'simulated'],
  ]);
  expect((await call(f.space + '/members/member', owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, member)).status).toBe(404);
});

it('scopes guest tokens by device and enforces revocation on HTTP and open sockets', async () => {
  const f = await fixture();
  const other = await fixture();
  const grant = { ...policy, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const path = f.space + '/invitations';
  expect((await call(path, owner, 'POST', { kind: 'guest', devices: [f.id], grant: policy })).status).toBe(
    400,
  );
  const inv = await json(path, owner, 'POST', { kind: 'guest', devices: [f.id], grant }, 201);
  expect(await json(f.device, inv.token)).toMatchObject({ id: f.id });
  expect((await call(other.device, inv.token)).status).toBe(404);
  const { ws, next } = await openSocket(f.device, inv.token);
  expect(await next()).toMatchObject({ acknowledgedLevel: 0 });
  expect((await call(path + '/' + inv.id, owner, 'DELETE')).status).toBe(204);
  expect((await call(f.device, inv.token)).status).toBe(401);
  const closed = new Promise((resolve) =>
    ws.addEventListener('close', (e) => resolve(e.code), { once: true }),
  );
  ws.send(JSON.stringify({ type: 'hold', level: 3 }));
  expect(await closed).toBe(1008);
});

it('accepts identified invitations only for their named Clerk subject', async () => {
  const f = await fixture();
  const inv = await json(
    f.space + '/invitations',
    owner,
    'POST',
    { kind: 'identified', userId: 'member', devices: [f.id], grant: policy },
    201,
  );
  expect(inv.token).toBeUndefined();
  const accept = '/invitations/' + inv.id + '/accept';
  expect((await call(accept, owner, 'POST')).status).toBe(404);
  expect((await call(accept, member, 'POST')).status).toBe(204);
  expect((await call(accept, member, 'POST')).status).toBe(204);
  expect(await json(f.device, member)).toMatchObject({ id: f.id });
});

async function openSocket(device, jwt) {
  const response = await mf.dispatchFetch(base + device + '/live', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + jwt },
  });
  expect(response.status).toBe(101);
  expect(response.headers.get('sec-websocket-protocol')).toBe('concurrent.v1');
  const ws = response.webSocket;
  const queued = [],
    waiting = [];
  ws.addEventListener('message', (e) => {
    const data = JSON.parse(e.data);
    const resolve = waiting.shift();
    if (resolve) resolve(data);
    else queued.push(data);
  });
  ws.accept();
  return {
    ws,
    next: () =>
      queued.length ? Promise.resolve(queued.shift()) : new Promise((resolve) => waiting.push(resolve)),
  };
}

it('broadcasts acknowledged hold, release, and autonomous deadman after a missed heartbeat', async () => {
  const f = await fixture();
  const { ws, next } = await openSocket(f.device, owner);
  expect(await next()).toMatchObject({ requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null });
  ws.send(JSON.stringify({ type: 'hold', level: 32 }));
  expect(await next()).toMatchObject({ requestedLevel: 32, acknowledgedLevel: 32 });
  ws.send(JSON.stringify({ type: 'release' }));
  expect(await next()).toMatchObject({ requestedLevel: 0, acknowledgedLevel: 0 });
  ws.send(JSON.stringify({ type: 'hold', level: 22 }));
  const held = await next();
  expect(held).toMatchObject({ acknowledgedLevel: 22 });
  const stopped = await next();
  expect(stopped).toMatchObject({ requestedLevel: 0, acknowledgedLevel: 0 });
  expect(stopped.lastAckAt - held.lastAckAt).toBeGreaterThanOrEqual(1500);
  ws.send(JSON.stringify({ type: 'hold', level: 22 }));
  expect(await next()).toEqual({ error: 'release_required' });
  ws.send(JSON.stringify({ type: 'release' }));
  expect(await next()).toMatchObject({ acknowledgedLevel: 0 });
  ws.close(1000);
});

it('publishes the request contracts and both bearer schemes', async () => {
  const res = await mf.dispatchFetch('https://worker.test/openapi.json');
  expect(res.status).toBe(200);
  const doc = await res.json();
  expect(Object.keys(doc.components.securitySchemes)).toEqual([
    'ClerkBearer',
    'GuestToken',
    'LiveProtocol',
    'LiveQuery',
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
  const entry = { id: f.id, name: 'Test', kind: 'openshock', spaceId, online: true };
  expect(await json('/devices', jwt)).toEqual([{ ...entry, owner: false, grant: policy }]);
  expect((await json('/devices')).find((d) => d.id === f.id)).toMatchObject({ ...entry, owner: true });
  expect(await json(f.device + '/members')).toEqual(await json(f.space + '/members'));
  expect((await call(f.device + '/members', jwt)).status).toBe(404);
  const { vibrate, sound, shock, ...defaults } = policy;
  const grant = { ...defaults, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const invite = { kind: 'guest', grant };
  expect((await call(f.device + '/invitations', jwt, 'POST', invite)).status).toBe(404);
  expect(
    (await call(f.device + '/invitations', owner, 'POST', { ...invite, devices: ['another'] })).status,
  ).toBe(400);
  const guest = await json(f.device + '/invitations', owner, 'POST', invite, 201);
  expect(await json('/devices', guest.token)).toEqual([
    { ...entry, owner: false, grant: { ...grant, vibrate: false, sound: false, shock: false } },
  ]);
  expect(
    await json(
      f.device + '/commands',
      guest.token,
      'POST',
      { mode: 'shock', durationMs: 500, intensity: 1 },
      403,
    ),
  ).toEqual({ error: 'mode_denied' });
});

it('only accepts alternative bearer transports on live upgrades, with deterministic precedence', async () => {
  const f = await fixture();
  const url = base + f.device + '/live';
  for (const [headers, query, expected] of [
    [{ Authorization: 'Bearer ' + owner, 'Sec-WebSocket-Protocol': 'bearer.invalid' }, 'invalid', 101],
    [{ Authorization: 'Bearer invalid' }, owner, 401],
    [{ Authorization: 'Basic invalid' }, owner, 401],
    [{ 'Sec-WebSocket-Protocol': 'bearer.' + owner }, 'invalid', 101],
    [{ 'Sec-WebSocket-Protocol': 'bearer.invalid' }, owner, 401],
    [{}, owner, 101],
  ]) {
    const res = await mf.dispatchFetch(url + '?access_token=' + query, {
      headers: { Upgrade: 'websocket', ...headers },
    });
    expect(res.status).toBe(expected);
    if (expected === 101)
      expect(res.headers.get('sec-websocket-protocol')).toBe(headers['Sec-WebSocket-Protocol'] ?? null);
    if (res.webSocket) {
      res.webSocket.accept();
      res.webSocket.close(1000);
    }
  }
  expect(
    (await mf.dispatchFetch(base + '/me?access_token=' + owner, { headers: { Upgrade: 'websocket' } }))
      .status,
  ).toBe(401);
  expect((await mf.dispatchFetch(url + '?access_token=' + owner)).status).toBe(401);
});

it('keeps credentials out of responses, stored rows, logs and errors; a different key fails closed', async () => {
  const f = await fixture();
  const other = await fixture();
  const path = f.space + '/connections';
  const secrets = Array.from({ length: 4 }, () => randomBytes(18).toString('hex'));
  const [username, apiKey, shareCode, remoteId] = secrets;
  const config = { kind: 'pishock', username, apiKey, shareCode };
  const input = { kind: 'pishock', label: 'House', config };
  expect((await call(path, member, 'GET')).status).toBe(404);
  const c = await json(path, owner, 'POST', input, 201);
  expect(c).toEqual({
    id: expect.any(String),
    createdAt: expect.any(String),
    label: 'House',
    kind: 'pishock',
    deviceIds: [],
  });
  const register = { name: 'Linked', kind: 'pishock', remoteId, connectionId: c.id };
  expect(await json(other.space + '/devices', owner, 'POST', register, 400)).toEqual({
    error: 'invalid_link',
  });
  expect(await json(f.device, owner, 'PATCH', { connectionId: c.id, remoteId }, 400)).toEqual({
    error: 'invalid_link',
  });
  const device = await json(f.space + '/devices', owner, 'POST', register, 201);
  const metadata = await json(path);
  expect(metadata).toEqual([{ ...c, deviceIds: [device.id] }]);
  const all = await json('/devices');
  expect(all.find((d) => d.id === device.id)).toMatchObject({ name: 'Linked', owner: true, online: true });
  const stop = await json('/devices/' + device.id + '/stop', owner, 'POST');
  expect(stop).toEqual({ type: 'stop_requested', simulated: false });
  expect(vendorRequests.slice(-2).map((r) => r.url)).toEqual([
    'https://do.pishock.com/api/GetShockerInfo',
    'https://do.pishock.com/api/apioperate/',
  ]);
  expect(vendorRequests.at(-1).payload).toMatchObject({ Code: remoteId, Intensity: 0 });
  const stored = await db.prepare('SELECT * FROM connections WHERE id=?').bind(c.id).first();
  const link = await db.prepare('SELECT * FROM device_connections WHERE deviceId=?').bind(device.id).first();
  const wrongKey = randomBytes(32).toString('base64');
  const unreadable = await seal(wrongKey, c.id, JSON.stringify(config));
  await db.prepare('UPDATE connections SET ciphertext=? WHERE id=?').bind(unreadable, c.id).run();
  const before = vendorRequests.length;
  const failure = await json('/devices', owner, 'GET', undefined, 503);
  expect(failure).toEqual({ error: 'credentials_unavailable' });
  expect(vendorRequests.length).toBe(before);
  const invalid = await json(path, owner, 'POST', { ...input, config: { ...config, apiKey: [] } }, 400);
  const audit = await db.prepare('SELECT * FROM audit_log WHERE deviceId=?').bind(device.id).all();
  const observable = JSON.stringify([
    c,
    device,
    all,
    metadata,
    stop,
    failure,
    invalid,
    stored,
    link,
    audit.results,
    runtimeLog,
  ]);
  for (const secret of secrets) expect(observable.includes(secret)).toBe(false);
  expect((await call(path + '/' + c.id, owner, 'DELETE')).status).toBe(204);
  expect(await json(path)).toEqual([]);
  expect(
    await db
      .prepare('SELECT COUNT(*) AS n FROM device_connections WHERE deviceId=?')
      .bind(device.id)
      .first('n'),
  ).toBe(0);
});

it('documents all public operations and their successful responses', async () => {
  const { paths } = await (await mf.dispatchFetch('https://worker.test/openapi.json')).json();
  const expected = {
    '/healthz': 'get:200',
    '/openapi.json': 'get:200',
    '/me': 'get:200',
    '/spaces': 'get:200 post:201',
    '/spaces/{spaceId}': 'delete:204 get:200 patch:200',
    '/devices': 'get:200',
    '/spaces/{spaceId}/devices': 'get:200 post:201',
    '/devices/{deviceId}': 'delete:204 get:200 patch:200',
    '/devices/{deviceId}/members': 'get:200',
    '/devices/{deviceId}/invitations': 'post:201',
    '/devices/{deviceId}/commands': 'post:200',
    '/devices/{deviceId}/stop': 'post:200',
    '/devices/{deviceId}/live': 'get:101',
    '/spaces/{spaceId}/members': 'get:200 post:201',
    '/spaces/{spaceId}/members/{userId}': 'delete:204 get:200 patch:200',
    '/devices/{deviceId}/grants': 'get:200',
    '/devices/{deviceId}/grants/{userId}': 'delete:204 get:200 put:200',
    '/spaces/{spaceId}/invitations': 'post:201',
    '/spaces/{spaceId}/invitations/{invitationId}': 'delete:204',
    '/invitations/{invitationId}/accept': 'post:204',
    '/spaces/{spaceId}/connections': 'get:200 post:201',
    '/spaces/{spaceId}/connections/{connectionId}': 'delete:204',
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
    ['stop', undefined, 'simulated'],
    ['shock', 90, 'mode_denied'],
    ['shock', 14, 'simulated'],
  ]);
});
