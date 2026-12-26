import { createHmac, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { origin, startWorker, token } from './worker.mjs';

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
let w, mf, db;
const json = (...args) => w.json(...args);
async function fixture() {
  const f = await w.fixture();
  return { spaceId: f.space.split('/').pop(), deviceId: f.id, device: f.device };
}
beforeAll(async () => {
  w = await startWorker();
  ({ mf, db } = w);
});
afterAll(() => w?.dispose());

// ---- Webhooks ----

function signed(id, secret, payload, { timestamp = Math.floor(Date.now() / 1000), nonce = randomBytes(12).toString('hex') } = {}) {
  const body = JSON.stringify(payload);
  const digest = createHmac('sha256', secret).update(`${timestamp}.${nonce}.${body}`).digest('hex');
  return mf.dispatchFetch(origin + '/hooks/' + id, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Concurrent-Signature': `t=${timestamp},n=${nonce},v1=${digest}` },
    body,
  });
}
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
  expect(await json(f.device + '/grants')).toEqual([{ userId: 'webhook:' + hook.id, grant: closed }]);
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
  await json(f.device + '/webhooks/' + hook.id, owner, 'DELETE', undefined, 204);
  expect((await json('/spaces/' + f.spaceId + '/members')).map((m) => m.userId)).toEqual(['member', 'owner']);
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
  expect(await tool('cg_' + inv.id, 'list_devices', {})).toMatchObject({
    isError: false,
    structuredContent: { devices: [{ id: f.deviceId, name: 'Test', kind: 'openshock' }] },
  });
  expect(await tool('cg_' + inv.id, 'send_command', { deviceId: f.deviceId, mode: 'sound', intensity: 50, durationMs: 1000 })).toEqual({
    resultType: 'complete',
    content: [{ type: 'text', text: 'mode_denied' }],
    isError: true,
  });
  expect(
    (await tool('cg_' + inv.id, 'send_command', { deviceId: f.deviceId, mode: 'vibrate', intensity: 90, durationMs: 5000 }))
      .structuredContent,
  ).toMatchObject({ requestedLevel: 15, acknowledgedLevel: 15 });
  expect((await tool('cg_' + inv.id, 'get_device_state', { deviceId: f.deviceId })).structuredContent).toMatchObject({
    requestedLevel: 15,
  });
  expect((await tool('cg_' + inv.id, 'stop', { deviceId: f.deviceId })).structuredContent).toMatchObject({
    requestedLevel: 0,
    acknowledgedLevel: 0,
  });
  expect(await tool('cg_' + inv.id, 'set_grant', { deviceId: f.deviceId, userId: 'x', grant: closed })).toMatchObject({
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

it('describes the webhook routes in OpenAPI', async () => {
  const doc = await (await mf.dispatchFetch(origin + '/openapi.json')).json();
  expect(Object.keys(doc.paths).filter((p) => p.includes('webhooks'))).toEqual([
    '/api/v1/devices/{deviceId}/webhooks',
    '/api/v1/devices/{deviceId}/webhooks/{webhookId}',
    '/api/v1/devices/{deviceId}/webhooks/{webhookId}/secret',
  ]);
});

it('a key for a program works over MCP within its grant, opens nothing as a link, and ends when revoked', async () => {
  const f = await fixture();
  const grant = { ...closed, vibrate: true, maxIntensity: 30, maxDuration: 5 };
  const { id } = await json(f.device + '/invitations', owner, 'POST', { kind: 'key', name: 'Asistente', grant }, 201);
  const rpc = (name, args) =>
    mf.dispatchFetch(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer cg_' + id, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
  const listed = await (await rpc('list_devices', {})).json();
  expect(listed.result.structuredContent.devices).toMatchObject([{ id: f.deviceId }]);
  const sent = await (await rpc('send_command', { deviceId: f.deviceId, mode: 'vibrate', intensity: 90, durationMs: 1000 })).json();
  expect(sent.result.structuredContent).toMatchObject({ requestedLevel: 30 });
  const refused = await (await rpc('send_command', { deviceId: f.deviceId, mode: 'shock', intensity: 5, durationMs: 1000 })).json();
  expect(refused.result.isError).toBe(true);
  expect((await mf.dispatchFetch(origin + '/api/v1/invitations/' + id)).status).toBe(404);
  expect((await w.call('/invitations/' + id + '/accept', token('someone'), 'POST')).status).toBe(404);
  expect((await w.call('/spaces/' + f.spaceId + '/invitations/' + id, owner, 'DELETE')).status).toBe(204);
  expect((await rpc('list_devices', {})).status).toBe(401);
});
