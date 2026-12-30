import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cableKey } from './cable.mjs';
import { grant, setup, token } from './faults.mjs';
import { fire, minuteWithRoom, origin } from './worker.mjs';

// What nobody but the owner may do, and what has to be refused at the door.
const b = setup({ GUEST_TOKEN_SECRET: 'a-fixed-secret-that-is-long-enough' });
const owner = token('owner');
const PAST = '2020-01-01T00:00:00Z';
const everything = { ...grant, sound: true, shock: true, maxIntensity: 100, maxDuration: null, games: true, webhooks: true };
const rules = [{ when: [], command: { mode: 'stop' } }];
const post = (path, body, headers) => b.w.mf.dispatchFetch(origin + path, { method: 'POST', body, headers });

/** Every table but the ones that a refused request may write to. */
async function rows() {
  const { results } = await b.w.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%' AND name NOT IN ('audit_log','rate_limits')").all();
  return Promise.all(results.map(async ({ name }) => [name, (await b.w.db.prepare(`SELECT * FROM "${name}"`).all()).results]));
}

/** What somebody may call with a grant on the device, and has tests of its own. */
const THEIRS = {
  member: `get /me, patch /me, delete /me, get /devices, get /spaces, post /spaces, get /spaces/{spaceId}/devices, get /devices/{deviceId},
    get /devices/{deviceId}/state, get /devices/{deviceId}/live, post /devices/{deviceId}/commands, post /devices/{deviceId}/stop, get /devices/{deviceId}/keys,
    post /devices/{deviceId}/keys, get /devices/{deviceId}/integrations, get /oauth/request, post /oauth/request, get /push-key, put /push, delete /push, put /devices/{deviceId}/told`,
  guest: `get /me, get /devices, get /spaces, get /spaces/{spaceId}/devices, get /devices/{deviceId}, get /devices/{deviceId}/state,
    get /devices/{deviceId}/live, post /devices/{deviceId}/commands, post /devices/{deviceId}/stop`,
};
/** It reads the body before it looks who asks. */
const BODIES = { 'put /spaces/{spaceId}/invitations/{invitationId}': { grant }, 'patch /people/{userId}': { paused: true } };

it.each(['member', 'guest'])('a %s who may do everything on a device manages nothing of it', async (kind) => {
  const { w } = b;
  const f = await w.linked();
  const link = await w.json(f.space + '/invitations', owner, 'POST', { kind: 'guest', devices: [f.id], grant: everything }, 201);
  const jwt = kind === 'guest' ? 'cg_' + link.code : await w.join(f, 'vera', everything);
  await w.json(f.space + '/members', owner, 'POST', { userId: 'leo' }, 201);
  await w.json(f.device + '/grants/leo', owner, 'PUT', grant);
  const hook = await w.json(f.device + '/webhooks', owner, 'POST', { name: 'Hook', rules }, 201);
  const key = await cableKey(w, f);
  const spaceId = f.space.split('/')[2];
  await w.db.batch([
    w.db.prepare("INSERT INTO oauth_authorizations(id,userId,clientId,name,returnsTo,modes,createdAt) VALUES (?1,'owner',?1,'Lights','','[\"vibrate\"]',1)").bind('auth-' + f.id),
    w.db.prepare("INSERT INTO oauth_grants(authorizationId,userId,spaceId,deviceId,policy) VALUES (?,'owner',?,?,?)").bind('auth-' + f.id, spaceId, f.id, JSON.stringify(grant)),
    w.db.prepare('INSERT INTO oauth_tokens(id,authorizationId,accessHash,accessExpiresAt,refreshHash,expiresAt) VALUES (?1,?1,?1,?2,?1,?2)').bind('auth-' + f.id, Date.now() + 600_000),
  ]);
  const ids = { spaceId, deviceId: f.id, userId: 'leo', invitationId: link.id, connectionId: f.connection.split('/').at(-1), webhookId: hook.id, keyId: key.id, integrationId: 'auth-' + f.id };

  const before = await rows();
  const { paths } = await (await w.mf.dispatchFetch(origin + '/openapi.json')).json();
  const theirs = THEIRS[kind].split(',').map((route) => route.trim());
  const reached = [];
  for (const [template, operations] of Object.entries(paths))
    for (const [method, { security }] of Object.entries(operations)) {
      const route = `${method} ${template.replace('/api/v1', '')}`;
      if (!security || theirs.includes(route)) continue;
      const path = template.replace('/api/v1', '').replace(/\{(\w+)\}/g, (_, name) => ids[name]);
      const { status } = await w.call(path, jwt, method.toUpperCase(), ['get', 'delete'].includes(method) ? undefined : (BODIES[route] ?? {}));
      if (![403, 404].includes(status)) reached.push(route + ' ' + status);
    }
  expect(reached).toEqual([]);
  expect(await rows()).toEqual(before);
});

it('makes, lists and revokes no key for somebody whose permission has ended', async () => {
  const { w } = b;
  const f = await w.fixture();
  const past = await w.join(f, 'past', grant);
  const key = await w.json(f.device + '/keys', past, 'POST', { name: 'Widget' }, 201);
  await w.json(f.device + '/grants/past', owner, 'PUT', { ...grant, expiresAt: PAST });
  for (const [path, method, body] of [['', 'GET'], ['', 'POST', { name: 'Another' }], ['/' + key.id, 'DELETE']])
    expect(await w.json(f.device + '/keys' + path, past, method, body, 404), method).toEqual({ error: 'device_not_found' });
});

it('the list of devices says the pause and the warning that the owner set on one, as the device does', async () => {
  const { w } = b;
  const f = await w.fixture();
  const nora = await w.join(f, 'nora', grant);
  const link = await w.json(f.space + '/invitations', owner, 'POST', { kind: 'guest', devices: [f.id], grant }, 201);
  await w.json(f.device, owner, 'PATCH', { paused: true, warn: 60 });
  for (const who of [nora, 'cg_' + link.code]) expect((await w.json('/devices', who)).map((d) => d.grant)).toEqual([{ ...grant, paused: true, warn: 60 }]);
  expect((await w.json('/devices')).find((d) => d.id === f.id).grant).not.toHaveProperty('paused');
});

it('takes no MCP request from the page of another site', async () => {
  const ask = (headers) => post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), { Authorization: 'Bearer ' + owner, ...headers });
  expect((await ask({ Origin: 'https://elsewhere.example' })).status).toBe(403);
  expect((await ask({ Origin: origin })).status).toBe(200);
  expect((await ask({})).status).toBe(200);
});

it('the secret of a webhook stays the one that its sender has', async () => {
  const { w } = b;
  const f = await w.fixture();
  await w.db.prepare("INSERT INTO webhooks(id,spaceId,deviceId,name,rules,salt,createdAt) VALUES ('hook-1',?,?,'Old',?,'00ff',1)").bind(f.space.split('/')[2], f.id, JSON.stringify([{ when: [{ path: '$.never', op: 'exists' }], command: { mode: 'stop' } }])).run();
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', 'whsec_b0d0a2a92d06ffc49ff63d587712ce0e5045dfee04bb737b66ea745623c2b505').update(`${t}.nonce-of-this-test.{}`).digest('hex');
  const answer = await post('/hooks/hook-1', '{}', { 'X-Concurrent-Signature': `t=${t},n=nonce-of-this-test,v1=${v1}` });
  expect(await answer.json()).toEqual({ matched: null });
});

it('an invitation is revoked through its own space only', async () => {
  const { w } = b;
  const [f, other] = [await w.fixture(), await w.fixture()];
  const { id, code } = await w.json(f.space + '/invitations', owner, 'POST', { kind: 'guest', devices: [f.id], grant }, 201);
  expect((await w.call(other.space + '/invitations/' + id, owner, 'DELETE')).status).toBe(404);
  await w.json(f.device, 'cg_' + code);
});

it('one address calls webhooks without a good signature 120 times a minute, and registers 30 programs', async () => {
  await minuteWithRoom();
  // It looks signed.
  const signature = { 'X-Concurrent-Signature': `t=${Math.floor(Date.now() / 1000)},n=nonce-of-this-test,v1=${'0'.repeat(64)}` };
  const statuses = async (path, times, body) => {
    const all = await Promise.all(Array.from({ length: times }, () => post(path, body, { 'CF-Connecting-IP': '203.0.113.7', 'Content-Type': 'application/json', ...signature }).then((r) => r.status)));
    return all.reduce((count, status) => ({ ...count, [status]: (count[status] ?? 0) + 1 }), {});
  };
  expect(await statuses('/hooks/nobody', 123, '{}')).toEqual({ 401: 120, 429: 3 });
  expect(await statuses('/oauth/register', 32, JSON.stringify({ redirect_uris: ['https://app.example/'] }))).toEqual({ 201: 30, 429: 2 });
  expect((await post('/hooks/nobody', '{}', { 'CF-Connecting-IP': '203.0.113.8', ...signature })).status).toBe(401);
}, 40_000);

describe('with a GUEST_TOKEN_SECRET that is too short', () => {
  const short = setup({ GUEST_TOKEN_SECRET: 'x'.repeat(31) });

  it('signs nothing and trusts no signature, and leaves no webhook without a secret', async () => {
    const { w } = short;
    const f = await w.fixture();
    const unavailable = { error: 'signing_unavailable' };
    expect(await w.json(f.device + '/webhooks', owner, 'POST', { name: 'Hook', rules }, 503)).toEqual(unavailable);
    expect(await w.json(f.device + '/webhooks')).toEqual([]);

    // One from before the check.
    await w.db.prepare("INSERT INTO webhooks(id,spaceId,deviceId,name,rules,salt,createdAt) VALUES ('hook-2',?,?,'Old',?,'00ff',1)").bind(f.space.split('/')[2], f.id, JSON.stringify(rules)).run();
    expect(await w.json(f.device + '/webhooks/hook-2/secret', owner, 'POST', undefined, 503)).toEqual(unavailable);
    expect(await w.db.prepare("SELECT salt FROM webhooks WHERE id='hook-2'").first('salt')).toBe('00ff');
    const secret = 'whsec_' + createHmac('sha256', 'x'.repeat(31)).update('concurrent:webhook:hook-2:00ff').digest('hex');
    const answer = await fire(w, { id: 'hook-2', secret }, {});
    expect([answer.status, await answer.json()]).toEqual([503, unavailable]);
  });
});
