import { beforeAll, expect, it } from 'vitest';
import { setup, token } from './faults.mjs';
import { migrate } from './migrate.mjs';
import { fire, minuteWithRoom, origin } from './worker.mjs';

const owner = token('owner');
const closed = {
  view: true,
  vibrate: false,
  sound: false,
  shock: false,
  maxIntensity: 0,
  maxDuration: 0,
  cooldown: 0,
  games: false,
  webhooks: false,
};
const b = setup();
let w, mf, db, json;
beforeAll(() => void ({ w, mf, db, json } = b));
async function fixture() {
  const f = await w.fixture();
  return { ...f, spaceId: f.space.split('/').pop(), deviceId: f.id };
}

// ---- Webhooks ----

const signed = (id, secret, payload, when) => fire(w, { id, secret }, payload, when);
const rules = [
  {
    when: [{ path: '$.event', op: 'eq', value: 'tip' }],
    command: { mode: 'vibrate', intensity: { path: '$.amount', scale: 10 }, durationMs: 4000 },
  },
  { when: [{ path: '$.event', op: 'eq', value: 'raid' }], command: { mode: 'shock', intensity: 50, durationMs: 500 } },
];

it('creates a webhook with every mode off and shows its secret once', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Stream', rules }, 201);
  expect(hook).toMatchObject({ deviceId: f.deviceId, name: 'Stream', url: '/hooks/' + hook.id, grant: closed });
  expect(hook.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
  const listed = await json(f.device + '/webhooks');
  expect(listed.map((h) => Object.keys(h).sort())).toEqual([
    ['createdAt', 'deviceId', 'grant', 'id', 'name', 'rules', 'url'],
  ]);
  expect(await w.lentTo(f, 'webhook:' + hook.id)).toMatchObject({ own: true, grant: closed });
  const res = await signed(hook.id, hook.secret, { event: 'tip', amount: 3 });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ matched: 0, error: 'mode_denied' });
});

it('rejects bad signatures, unknown hooks and replays', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Hook', rules }, 201);
  const bad = await signed(hook.id, 'whsec_wrong', { event: 'tip', amount: 1 });
  expect(bad.status).toBe(401);
  expect(await bad.json()).toEqual({ error: 'bad_signature' });
  const unknown = await signed('nope', hook.secret, { event: 'tip', amount: 1 });
  expect(unknown.status).toBe(401);
  expect(await unknown.json()).toEqual({ error: 'bad_signature' });
  const stale = await signed(hook.id, hook.secret, { event: 'none' }, { timestamp: Math.floor(Date.now() / 1000) - 301 });
  expect(await stale.json()).toEqual({ error: 'stale' });
  const once = { nonce: 'replay-nonce-0001' };
  const first = await signed(hook.id, hook.secret, { event: 'none' }, once);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ matched: null });
  const second = await signed(hook.id, hook.secret, { event: 'none' }, once);
  expect(second.status).toBe(409);
  expect(await second.json()).toEqual({ error: 'replayed' });
});

it('clamps a templated intensity to the webhook grant and never shocks without shock', async () => {
  const f = await fixture();
  const grant = { ...closed, vibrate: true, maxIntensity: 20, maxDuration: 2 };
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Tips', rules, grant }, 201);
  const tip = await signed(hook.id, hook.secret, { event: 'tip', amount: 9 });
  expect(tip.status).toBe(200);
  expect(await tip.json()).toMatchObject({ matched: 0, requestedLevel: 20, acknowledgedLevel: 20 });
  const raid = await signed(hook.id, hook.secret, { event: 'raid' });
  expect(raid.status).toBe(403);
  expect(await raid.json()).toEqual({ matched: 1, error: 'mode_denied' });
  const audit = await db
    .prepare('SELECT actor,command,outcome FROM audit_log WHERE deviceId=? ORDER BY id')
    .bind(f.deviceId)
    .all();
  expect(audit.results.map((r) => [r.actor, JSON.parse(r.command), r.outcome])).toEqual([
    ['member:webhook:' + hook.id, { mode: 'vibrate', intensity: 20, durationMs: 2000 }, 'simulated'],
    ['member:webhook:' + hook.id, { mode: 'shock', intensity: 50, durationMs: 500 }, 'mode_denied'],
  ]);
});

it('limits management to the owner and cleans up the webhook member on delete', async () => {
  const f = await fixture();
  await json('/spaces/' + f.spaceId + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', { ...closed, vibrate: true, maxIntensity: 10, maxDuration: 1 });
  await json(f.device + '/webhooks', token('member'), 'POST', { name: 'X', rules }, 404);
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Gone', rules }, 201);
  expect((await json(f.device + '/webhooks/' + hook.id + '/secret', owner, 'POST')).secret).not.toBe(hook.secret);
  const stale = await signed(hook.id, hook.secret, { event: 'none' });
  expect(stale.status).toBe(401);
  // It goes away as a webhook, and not as a person, which would leave it without a grant.
  expect(await json('/spaces/' + f.spaceId + '/members/webhook:' + hook.id, owner, 'DELETE', undefined, 404)).toEqual({ error: 'member_not_found' });
  await json(f.device + '/webhooks/' + hook.id, owner, 'PATCH', { grant: closed });
  await json(f.device + '/webhooks/' + hook.id, owner, 'DELETE', undefined, 204);
  expect((await json('/spaces/' + f.spaceId + '/members')).map((m) => m.userId)).toEqual(['member', 'owner']);
});

const stops = [{ when: [{ path: '$.event', op: 'eq', value: 'panic' }], command: { mode: 'stop' } }, ...rules];
const count = (statuses) => statuses.reduce((all, status) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});

it('a signed stop gets there whatever else its address sends, and what is not signed is held back', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Home', rules: stops }, 201);
  await json(f.device + '/commands', owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 60_000 });
  await minuteWithRoom();
  const address = '203.0.113.20';
  const send = async (secret, payload, more) => (await signed(hook.id, secret, payload, { address, ...more })).status;
  const bad = (times) => Promise.all(Array.from({ length: times }, () => send('whsec_wrong', { event: 'panic' })));
  expect(count(await bad(123))).toEqual({ 401: 120, 429: 3 });
  expect((await json(f.device + '/state')).mode).toBe('vibrate');

  expect(await send(hook.secret, { event: 'panic' })).toBe(200);
  expect(await json(f.device + '/state')).toMatchObject({ mode: null, acknowledgedLevel: 0 });
  // Neither does it cost the other events of that address anything, nor let what is not signed in again.
  expect(await send(hook.secret, { event: 'none' })).toBe(200);
  expect(count(await bad(2))).toEqual({ 429: 2 });
  expect((await signed(hook.id, 'whsec_wrong', { event: 'panic' }, { address: '203.0.113.21' })).status).toBe(401);
}, 40_000);

it('the stops of a webhook have a limit of their own, far above the one of its other events', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Home', rules: stops }, 201);
  await minuteWithRoom();
  const many = (times, event, address) => Promise.all(Array.from({ length: times }, async () => (await signed(hook.id, hook.secret, { event }, { address })).status));
  expect(count(await many(62, 'none', '203.0.113.30'))).toEqual({ 200: 60, 429: 2 });
  // More than an address may send of anything else.
  expect(count(await many(130, 'panic', '203.0.113.30'))).toEqual({ 200: 130 });
  await db.prepare('UPDATE rate_limits SET count=599 WHERE key=?').bind('stop:' + hook.id).run();
  expect(count(await many(3, 'panic', '203.0.113.31'))).toEqual({ 200: 1, 429: 2 });
}, 40_000);

it('a captured event that is sent again uses up nothing of the webhook, and is held back too', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Home', rules: stops }, 201);
  await minuteWithRoom();
  const again = { nonce: 'captured-nonce-01', timestamp: Math.floor(Date.now() / 1000), address: '203.0.113.40' };
  expect((await signed(hook.id, hook.secret, { event: 'panic' }, again)).status).toBe(200);
  const all = await Promise.all(Array.from({ length: 123 }, async () => (await signed(hook.id, hook.secret, { event: 'panic' }, again)).status));
  expect(count(all)).toEqual({ 409: 120, 429: 3 });
  expect(await db.prepare('SELECT count FROM rate_limits WHERE key=?').bind('stop:' + hook.id).first('count')).toBe(1);
  expect((await signed(hook.id, hook.secret, { event: 'panic' }, { address: again.address })).status).toBe(200);
}, 40_000);

it('refuses what has no signature, an old one or too much in it without asking the database', async () => {
  const f = await fixture();
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Home', rules: stops }, 201);
  const counted = async () => (await db.prepare('SELECT key FROM rate_limits WHERE key LIKE ?').bind('%203.0.113.50').all()).results;
  const post = (body, headers = {}) => mf.dispatchFetch(origin + '/hooks/' + hook.id, { method: 'POST', body, headers: { 'CF-Connecting-IP': '203.0.113.50', ...headers } });
  const bare = await post('{}');
  expect([bare.status, await bare.json()]).toEqual([401, { error: 'malformed' }]);
  const old = await signed(hook.id, hook.secret, { event: 'panic' }, { address: '203.0.113.50', timestamp: Math.floor(Date.now() / 1000) - 301 });
  expect([old.status, await old.json()]).toEqual([401, { error: 'stale' }]);
  const long = await post('x'.repeat(64 * 1024 + 1));
  expect([long.status, await long.json()]).toEqual([413, { error: 'payload_too_large' }]);
  expect(await counted()).toEqual([]);
});

// ---- MCP ----

const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
let rpcId = 0;
async function rpc(jwt, method, params = {}) {
  const res = await mf.dispatchFetch(origin + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + jwt,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': method,
      ...(params.name ? { 'Mcp-Name': params.name } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: { ...params, _meta: meta } }),
  });
  return { status: res.status, body: await res.json() };
}
const tool = async (jwt, name, args) => (await rpc(jwt, 'tools/call', { name, arguments: args })).body.result;

it('requires the API bearer and lists the tools', async () => {
  const anonymous = await mf.dispatchFetch(origin + '/mcp', { method: 'POST', body: '{}' });
  expect(anonymous.status).toBe(401);
  expect((await mf.dispatchFetch(origin + '/mcp', { headers: { Authorization: 'Bearer ' + owner } })).status).toBe(405);
  const list = await rpc(owner, 'tools/list');
  expect(list.status).toBe(200);
  expect(list.body.result.tools.map((t) => t.name)).toEqual([
    'list_devices',
    'get_device_state',
    'send_command',
    'stop',
    'list_members',
    'set_grant',
  ]);
});

it('denies a guest send_command without the mode, allows stop, and reads state', async () => {
  const f = await fixture();
  const grant = { ...closed, vibrate: true, maxIntensity: 15, maxDuration: 1, expiresAt: new Date(Date.now() + 60000).toISOString() };
  const inv = await json('/spaces/' + f.spaceId + '/invitations', owner, 'POST', { kind: 'guest', devices: [f.deviceId], grant }, 201);
  expect(await tool('cg_' + inv.code, 'list_devices', {})).toMatchObject({
    isError: false,
    structuredContent: { devices: [{ id: f.deviceId, name: 'Test', kind: 'openshock' }] },
  });
  expect(await tool('cg_' + inv.code, 'send_command', { deviceId: f.deviceId, mode: 'sound', intensity: 50, durationMs: 1000 })).toEqual({
    resultType: 'complete',
    content: [{ type: 'text', text: 'mode_denied' }],
    isError: true,
  });
  expect(
    (await tool('cg_' + inv.code, 'send_command', { deviceId: f.deviceId, mode: 'vibrate', intensity: 90, durationMs: 5000 }))
      .structuredContent,
  ).toMatchObject({ requestedLevel: 15, acknowledgedLevel: 15 });
  expect((await tool('cg_' + inv.code, 'get_device_state', { deviceId: f.deviceId })).structuredContent).toMatchObject({
    requestedLevel: 15,
  });
  expect((await tool('cg_' + inv.code, 'stop', { deviceId: f.deviceId })).structuredContent).toMatchObject({
    requestedLevel: 0,
    acknowledgedLevel: 0,
  });
  expect(await tool('cg_' + inv.code, 'set_grant', { deviceId: f.deviceId, userId: 'x', grant: closed })).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: 'device_not_found' }],
  });
});

it('lets the owner list members and set a grant', async () => {
  const f = await fixture();
  await json('/spaces/' + f.spaceId + '/members', owner, 'POST', { userId: 'member' }, 201);
  const grant = { ...closed, sound: true, maxIntensity: 40, maxDuration: 3 };
  expect((await tool(owner, 'set_grant', { deviceId: f.deviceId, userId: 'member', grant })).structuredContent).toEqual(grant);
  expect((await tool(owner, 'list_members', { spaceId: f.spaceId })).structuredContent).toEqual({
    members: [
      { spaceId: f.spaceId, userId: 'member', name: null },
      { spaceId: f.spaceId, userId: 'owner', name: null },
    ],
  });
});

it('a key for a program works over MCP within its grant, opens nothing as a link, and ends when revoked', async () => {
  const f = await fixture();
  const grant = { ...closed, vibrate: true, maxIntensity: 30, maxDuration: 5 };
  const { id, code } = await w.invite(f, { kind: 'key', name: 'Asistente', grant });
  const rpc = (name, args, key = 'cc_sk_' + code) =>
    mf.dispatchFetch(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
  const listed = await (await rpc('list_devices', {})).json();
  expect(listed.result.structuredContent.devices).toMatchObject([{ id: f.deviceId }]);
  // The prefix of a guest is for public links alone, and the one of a key for keys.
  const link = await w.invite(f, { kind: 'guest', grant });
  for (const wrong of ['cg_' + code, 'cc_sk_' + link.code, 'cc_sk_' + code + '_me', 'cc_sk_', 'cc_sk_AAAA-AAAA-AAAA', 'cc_' + code, 'sk_' + code, 'cc_sk_' + id]) expect((await rpc('list_devices', {}, wrong)).status).toBe(401);
  const sent = await (await rpc('send_command', { deviceId: f.deviceId, mode: 'vibrate', intensity: 90, durationMs: 1000 })).json();
  expect(sent.result.structuredContent).toMatchObject({ requestedLevel: 30 });
  const refused = await (await rpc('send_command', { deviceId: f.deviceId, mode: 'shock', intensity: 5, durationMs: 1000 })).json();
  expect(refused.result.isError).toBe(true);
  expect((await mf.dispatchFetch(origin + '/api/v1/invitations/' + code)).status).toBe(404);
  expect((await w.call('/invitations/' + code + '/accept', token('someone'), 'POST')).status).toBe(404);
  expect((await w.call('/spaces/' + f.spaceId + '/invitations/' + id, owner, 'DELETE')).status).toBe(204);
  expect((await rpc('list_devices', {})).status).toBe(401);
});

it('a key for several devices works on each of them within its permission there, over REST and MCP, and on no other', async () => {
  const f = await fixture();
  const more = async (name) => (await json('/spaces/' + f.spaceId + '/devices', owner, 'POST', { name, kind: 'openshock' }, 201)).id;
  const [second, outside] = [await more('Second'), await more('Outside')];
  const elsewhere = (await fixture()).deviceId;
  const grant = { ...closed, vibrate: true, maxIntensity: 30, maxDuration: 5 };
  const input = { kind: 'key', devices: [f.deviceId, second], grant, own: { [second]: { ...grant, sound: true, maxIntensity: 12 } } };
  const key = 'cc_sk_' + (await json('/spaces/' + f.spaceId + '/invitations', owner, 'POST', input, 201)).code;
  const both = [f.deviceId, second].sort();
  expect((await json('/devices', key)).map(({ id }) => id).sort()).toEqual(both);
  expect((await tool(key, 'list_devices', {})).structuredContent.devices.map(({ id }) => id).sort()).toEqual(both);

  const buzz = { mode: 'vibrate', intensity: 90, durationMs: 1000 };
  for (const [device, level] of [[f.deviceId, 30], [second, 12]]) {
    expect(await json(`/devices/${device}/commands`, key, 'POST', buzz)).toMatchObject({ requestedLevel: level });
    await json(`/devices/${device}/stop`, key, 'POST');
    expect((await tool(key, 'send_command', { deviceId: device, ...buzz })).structuredContent).toMatchObject({ requestedLevel: level });
    await tool(key, 'stop', { deviceId: device });
  }
  // Sound is only of the second one.
  expect((await w.call(`/devices/${f.deviceId}/commands`, key, 'POST', { ...buzz, mode: 'sound' })).status).toBe(403);
  expect(await json(`/devices/${second}/commands`, key, 'POST', { ...buzz, mode: 'sound' })).toMatchObject({ requestedLevel: 12 });
  for (const device of [outside, elsewhere]) {
    expect((await w.call(`/devices/${device}`, key)).status).toBe(404);
    expect((await w.call(`/devices/${device}/commands`, key, 'POST', buzz)).status).toBe(404);
    expect(await tool(key, 'send_command', { deviceId: device, ...buzz })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'device_not_found' }] });
  }
});

it('ends the keys from before the new prefix, and leaves the links as they are', async () => {
  const f = await fixture();
  const grant = { ...closed, vibrate: true, maxIntensity: 30, maxDuration: 5 };
  const made = (kind) => w.invite(f, { kind, grant });
  const [key, link, invited] = [await made('key'), await made('guest'), await made('member')];
  const status = async (who) => (await w.call(f.device, who)).status;
  expect([await status('cc_sk_' + key.code), await status('cg_' + link.code)]).toEqual([200, 200]);

  await migrate(db, '0018_new_api_keys.sql');

  expect([await status('cc_sk_' + key.code), await status('cg_' + key.code), await status('cg_' + link.code)]).toEqual([401, 401, 200]);
  const left = await json('/spaces/' + f.spaceId + '/invitations', owner);
  expect(left.map(({ id }) => id).sort()).toEqual([link.id, invited.id].sort());
  expect(await status('cc_sk_' + (await made('key')).code)).toBe(200);
});
