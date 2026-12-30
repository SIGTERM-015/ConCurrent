import { createHash, randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { grant, setup, sleep, token, until } from './faults.mjs';
import { base, origin } from './worker.mjs';

const b = setup();
const HOME = 'https://app.example/callback';
const owner = token('owner');
const buzz = { mode: 'vibrate', intensity: 20, durationMs: 1000 };

const form = (path, fields, headers = {}) =>
  b.w.mf.dispatchFetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: String(new URLSearchParams(fields)) });
async function register(input = {}, status = 201) {
  const response = await b.w.mf.dispatchFetch(origin + '/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': randomBytes(4).join('.') },
    body: JSON.stringify({ client_name: 'Lights', redirect_uris: [HOME], token_endpoint_auth_method: 'none', ...input }),
  });
  const out = await response.json();
  expect(response.status, JSON.stringify(out)).toBe(status);
  return out;
}
const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
const query = (client_id, challenge, more = {}) => {
  const all = { response_type: 'code', client_id, redirect_uri: HOME, scope: 'vibrate', state: 'st&te', code_challenge: challenge, code_challenge_method: 'S256', ...more };
  return '?' + new URLSearchParams(Object.entries(all).filter(([, value]) => value !== undefined));
};
/** A person says yes. Answers with what the program needs to go on. */
async function allow(f, { client, jwt = owner, limits = grant, ...more } = {}) {
  client ??= await register();
  const { verifier, challenge } = pkce();
  const { redirect } = await b.w.json('/oauth/request' + query(client.client_id, challenge, more), jwt, 'POST', { devices: [f.id].flat(), grant: limits });
  const answer = new URL(redirect);
  return { client, verifier, answer, code: answer.searchParams.get('code'), redirect_uri: more.redirect_uri ?? HOME };
}
const exchange = ({ client, verifier, code, redirect_uri }, more = {}, headers) =>
  form('/oauth/token', { grant_type: 'authorization_code', client_id: client.client_id, code, code_verifier: verifier, redirect_uri, ...more }, headers);
const refresh = (client, refresh_token) => form('/oauth/token', { grant_type: 'refresh_token', client_id: client.client_id, refresh_token });
async function connect(f, options) {
  const yes = await allow(f, options);
  const response = await exchange(yes);
  const tokens = await response.json();
  expect(response.status, JSON.stringify(tokens)).toBe(200);
  return { ...yes, tokens, jwt: tokens.access_token };
}
const refused = async (response, error = 'invalid_grant', status = 400) => {
  expect((await response.json()).error).toBe(error);
  expect(response.status).toBe(status);
};
const works = async (f, jwt) => (await b.w.call(f.device + '/state', jwt)).status;

it('goes from the address of the server to a command, as an assistant does', async () => {
  const { w } = b;
  const f = await w.linked();
  const get = async (url) => (await w.mf.dispatchFetch(url)).json();
  const anonymous = await w.mf.dispatchFetch(origin + '/mcp', { method: 'POST', body: '{}' });
  expect(anonymous.status).toBe(401);
  const challenge = anonymous.headers.get('WWW-Authenticate');
  const resource = await get(/resource_metadata="([^"]+)"/.exec(challenge)[1]);
  expect(challenge).toContain('scope="view vibrate sound shock"');
  expect(resource).toMatchObject({ resource: origin + '/mcp', authorization_servers: [origin] });
  const server = await get(resource.authorization_servers[0] + '/.well-known/oauth-authorization-server');
  expect(server).toMatchObject({
    issuer: origin,
    authorization_endpoint: origin + '/oauth/authorize',
    token_endpoint: origin + '/oauth/token',
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
  expect(server.token_endpoint_auth_methods_supported).toContain('none');

  const { answer, tokens, jwt } = await connect(f, { resource: origin + '/mcp', scope: 'vibrate sound offline_access' });
  expect(answer.origin + answer.pathname).toBe(HOME);
  expect(Object.fromEntries(answer.searchParams)).toEqual({ code: expect.stringMatching(/^cc_/), state: 'st&te', iss: origin });
  expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'view vibrate' });

  const rpc = async (method, params) =>
    (await (await w.mf.dispatchFetch(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })).json()).result;
  expect((await rpc('tools/list')).tools.map((t) => t.name)).toEqual(['list_devices', 'get_device_state', 'send_command', 'stop']);
  expect((await rpc('tools/call', { name: 'list_devices', arguments: {} })).structuredContent.devices).toMatchObject([{ id: f.id }]);
  const sent = await rpc('tools/call', { name: 'send_command', arguments: { deviceId: f.id, mode: 'vibrate', intensity: 90, durationMs: 1000 } });
  expect(sent.structuredContent).toMatchObject({ requestedLevel: 30 });
  await w.json(f.device + '/stop', jwt, 'POST');
  const rows = await w.db.prepare("SELECT actor FROM audit_log WHERE deviceId=? AND actor LIKE 'integration:%'").bind(f.id).all();
  expect(rows.results.map((r) => r.actor)).toEqual(Array(2).fill(expect.stringMatching(/^integration:[\w-]{36}:Lights:owner$/)));
  // The person who authorised it, and through what.
  expect((await w.json(f.device + '/history')).uses).toMatchObject([{ who: 'owner', app: 'Lights', mode: 'vibrate', intensity: 30 }]);
  expect((await w.call(f.device + '/history', jwt)).status).toBe(403);
});

it('keeps only hashes of codes, tokens and secrets', async () => {
  const { w } = b;
  const f = await w.fixture();
  const client = await register({ token_endpoint_auth_method: 'client_secret_post' });
  const yes = await allow(f, { client });
  const tokens = await (await exchange(yes, { client_secret: client.client_secret })).json();
  const kept = [];
  for (const table of ['clients', 'authorizations', 'grants', 'codes', 'tokens']) kept.push((await w.db.prepare('SELECT * FROM oauth_' + table).all()).results);
  for (const secret of [client.client_secret, yes.code, tokens.access_token, tokens.refresh_token]) {
    expect(secret.length).toBeGreaterThan(40);
    expect(JSON.stringify(kept)).not.toContain(secret);
  }
});

it('gives nothing for a code with another verifier, address or program, and gives it once', async () => {
  const { w } = b;
  const f = await w.fixture();
  const yes = await allow(f);
  const other = await register();
  await refused(await exchange(yes, { code_verifier: pkce().verifier }));
  await refused(await exchange(yes, { redirect_uri: HOME + '/' }));
  await refused(await exchange(yes, { client_id: other.client_id }));
  await refused(await exchange(yes, { client_id: 'nobody' }), 'invalid_client', 401);
  await refused(await exchange(yes, { resource: 'https://elsewhere.example' }), 'invalid_target');
  // None of those spent it.
  const { access_token } = await (await exchange(yes)).json();
  expect(await works(f, access_token)).toBe(200);
  // A second use means that somebody copied it, so what the first one got ends too.
  await refused(await exchange(yes));
  expect(await works(f, access_token)).toBe(401);
});

it('gives tokens to one of two requests that come at once with the same code', async () => {
  const f = await b.w.fixture();
  const yes = await allow(f);
  const all = await Promise.all([exchange(yes), exchange(yes)]);
  expect(all.map((r) => r.status).sort()).toEqual([200, 400]);
});

it('refuses a late code without ending what was connected before', async () => {
  const { w } = b;
  const f = await w.fixture();
  const first = await connect(f);
  const again = await allow(f, { client: first.client });
  await w.db.prepare('UPDATE oauth_codes SET expiresAt=? WHERE used=0').bind(Date.now() - 1).run();
  await refused(await exchange(again));
  await refused(await exchange(again));
  expect(await works(f, first.jwt)).toBe(200);
});

it('asks a program with a secret for it', async () => {
  const f = await b.w.fixture();
  const client = await register({ token_endpoint_auth_method: 'client_secret_basic' });
  const yes = await allow(f, { client });
  const basic = (secret) => ({ Authorization: 'Basic ' + btoa(`${client.client_id}:${secret}`) });
  await refused(await exchange(yes), 'invalid_client', 401);
  await refused(await exchange(yes, {}, basic('wrong')), 'invalid_client', 401);
  expect((await exchange(yes, {}, basic(client.client_secret))).status).toBe(200);
});

it('changes the refresh token on each use, and an old one ends the authorisation', async () => {
  const { w } = b;
  const f = await w.fixture();
  const { client, tokens, jwt } = await connect(f);
  await refused(await refresh(await register(), tokens.refresh_token));
  const second = await (await refresh(client, tokens.refresh_token)).json();
  expect(second.refresh_token).not.toBe(tokens.refresh_token);
  expect(await works(f, jwt)).toBe(401);
  expect(await works(f, second.access_token)).toBe(200);
  const third = await (await refresh(client, second.refresh_token)).json();
  // Not only the one just before: any that was ever used.
  await refused(await refresh(client, tokens.refresh_token));
  expect(await works(f, third.access_token)).toBe(401);
  await refused(await refresh(client, third.refresh_token));
  expect(await w.json(f.device + '/integrations')).toEqual([]);
});

it('ends an access token when its time is over', async () => {
  const { w } = b;
  const f = await w.fixture();
  const { client, tokens, jwt } = await connect(f);
  await w.db.prepare('UPDATE oauth_tokens SET accessExpiresAt=?').bind(Date.now() - 1).run();
  expect(await works(f, jwt)).toBe(401);
  expect(await works(f, (await (await refresh(client, tokens.refresh_token)).json()).access_token)).toBe(200);
});

it('lets a program disconnect one place, and only its own', async () => {
  const { w } = b;
  const f = await w.fixture();
  const one = await connect(f);
  const two = await connect(f, { client: one.client });
  const stranger = await register();
  await form('/oauth/revoke', { client_id: stranger.client_id, token: one.jwt });
  expect(await works(f, one.jwt)).toBe(200);
  expect((await form('/oauth/revoke', { client_id: one.client.client_id, token: one.tokens.refresh_token })).status).toBe(200);
  expect([await works(f, one.jwt), await works(f, two.jwt)]).toEqual([401, 200]);
  expect(await w.json(f.device + '/integrations')).toHaveLength(1);
  await form('/oauth/revoke', { client_id: one.client.client_id, token: two.jwt });
  expect(await works(f, two.jwt)).toBe(401);
  expect(await w.json(f.device + '/integrations')).toEqual([]);
  expect((await form('/oauth/revoke', { client_id: one.client.client_id, token: 'unknown' })).status).toBe(200);
});

it('never sends an answer to an address that the program did not register', async () => {
  const client = await register({ redirect_uris: [HOME, 'http://127.0.0.1/cb', 'http://localhost:9/cb', 'myapp://done'] });
  const ask = (redirect_uri, more) => b.w.call('/oauth/request' + query(client.client_id, pkce().challenge, { redirect_uri, ...more }));
  for (const uri of [HOME, 'http://127.0.0.1:51234/cb', 'http://localhost:4000/cb', 'myapp://done']) expect((await ask(uri)).status, uri).toBe(200);
  for (const uri of [HOME + '/', HOME + '?a=1', 'https://app.example:8443/callback', 'https://evil.example/callback', 'http://127.0.0.1:1/other', 'http://127.0.0.1.evil.example/cb', 'http://a@127.0.0.1/cb', 'https://127.0.0.1/cb', 'myapp://done/x', ''])
    await refused(await ask(uri), 'invalid_redirect_uri');
  const back = async (more) => new URL((await (await ask(HOME, more)).json()).back).searchParams;
  expect(Object.fromEntries(await back())).toEqual({ error: 'access_denied', state: 'st&te', iss: origin });
  for (const [more, error] of [
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ code_challenge: undefined }, 'invalid_request'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ scope: 'admin' }, 'invalid_scope'],
    [{ resource: 'https://elsewhere.example/mcp' }, 'invalid_target'],
  ]) {
    expect((await back(more)).get('error')).toBe(error);
    const f = await b.w.fixture();
    const yes = await b.w.call('/oauth/request' + query(client.client_id, pkce().challenge, more), owner, 'POST', { devices: [f.id], grant });
    await refused(yes, error);
  }
});

it('registers only addresses that are safe to go to', async () => {
  for (const uri of ['javascript:alert(1)', 'data:text/html,x', 'http://app.example/cb', 'https://app.example/cb#x', 'https://me@app.example/', 'nothing', '//app.example'])
    expect((await register({ redirect_uris: [uri] }, 400)).error, uri).toBe('invalid_redirect_uri');
  expect((await register({ redirect_uris: [] }, 400)).error).toBe('invalid_redirect_uri');
  expect((await register({ client_name: 'Good\u202E\u200Bname\n' })).client_name).toBe('Goodname');
});

it('reads what a program publishes about itself, and nothing that is not public', async () => {
  const { w } = b;
  const f = await w.fixture();
  const id = 'https://assistant.example/oauth/client.json';
  const publish = (document) => (w.provider.documents[id] = () => Response.json(document));
  const good = { client_id: id, client_name: 'Assistant', redirect_uris: ['http://localhost/callback'] };
  const ask = (client_id) => w.call('/oauth/request' + query(client_id, pkce().challenge, { redirect_uri: 'http://localhost:3118/callback' }));
  publish(good);
  expect(await (await ask(id)).json()).toMatchObject({ name: 'Assistant', returnsTo: null, modes: ['vibrate'], problem: null });
  const { jwt } = await connect(f, { client: good, redirect_uri: 'http://localhost:3118/callback' });
  expect(await works(f, jwt)).toBe(200);
  // One that prefers to sign its requests, and says that it can do without.
  publish({ ...good, token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] });
  expect((await ask(id)).status).toBe(200);

  for (const document of [{ ...good, client_id: 'https://other.example/x' }, { ...good, redirect_uris: [] }, { ...good, token_endpoint_auth_method: 'private_key_jwt' }, { ...good, padding: 'x'.repeat(20_000) }]) {
    publish(document);
    await refused(await ask(id), 'invalid_client');
  }
  w.provider.documents[id] = () => new Response(null, { status: 302, headers: { Location: 'https://inside.example/secret' } });
  await refused(await ask(id), 'invalid_client');
  expect(w.provider.reads).not.toContain('https://inside.example/secret');

  w.provider.reads.length = 0;
  for (const address of ['https://127.0.0.1/c', 'https://169.254.169.254/latest', 'https://[::1]/c', 'https://2130706433/c', 'https://0x7f.1/c', 'https://localhost/c', 'https://db.internal/c', 'https://assistant.example:8443/c', 'https://me:pw@assistant.example/c', 'https://assistant.example/', 'https://assistant.example', 'https://assistant.example/a/../c', 'https://assistant.example/c#x', 'https://assistant.example./c', origin + '/healthz', 'http://assistant.example/c'])
    await refused(await ask(address), 'invalid_client');
  expect(w.provider.reads).toEqual([]);
});

it('only a person who is signed in can authorise, on devices they may see and with what was asked', async () => {
  const { w } = b;
  const f = await w.fixture();
  const strange = await w.fixture();
  const vera = await w.join(f, 'vera', grant);
  const client = await register();
  const ask = (jwt, input, more) => w.call('/oauth/request' + query(client.client_id, pkce().challenge, more), jwt, 'POST', { devices: [f.id], grant, ...input });
  const path = base + '/oauth/request' + query(client.client_id, pkce().challenge);
  expect((await w.mf.dispatchFetch(path, { method: 'POST', body: JSON.stringify({ devices: [f.id], grant }) })).status).toBe(401);
  await refused(await ask(vera, { devices: [f.id, strange.id] }), 'device_not_found', 404);
  await refused(await ask(owner, { grant: { ...grant, shock: true } }), 'not_asked');
  await refused(await ask(owner, { grant: { ...grant, games: true } }), 'not_asked');
  await refused(await ask(owner, { grant: { ...grant, expiresAt: '2020-01-01T00:00:00Z' } }), 'expired');
  // Neither a key nor another program can say yes for a person.
  const key = await w.invite(f, { kind: 'key', grant });
  expect((await ask('cc_sk_' + key.code)).status).toBe(403);
  expect((await ask((await connect(f)).jwt)).status).toBe(403);
});

it('reaches the devices it was given and none of the routes that manage them', async () => {
  const { w } = b;
  const f = await w.fixture();
  const other = await b.another(f, 'Other', 'openshock');
  const { jwt } = await connect(f);
  expect((await w.json('/devices', jwt)).map((d) => [d.id, d.owner, d.grant.maxIntensity])).toEqual([[f.id, false, 30]]);
  expect(await w.json(f.space + '/devices', jwt)).toHaveLength(1);
  for (const path of ['', '/state']) await refused(await w.call('/devices/' + other.id + path, jwt), 'device_not_found', 404);
  await refused(await w.call(`/devices/${other.id}/commands`, jwt, 'POST', buzz), 'device_not_found', 404);

  const { paths } = await (await w.mf.dispatchFetch(origin + '/openapi.json')).json();
  const reached = [];
  for (const [template, operations] of Object.entries(paths))
    for (const [method, { security }] of Object.entries(operations)) {
      if (!security) continue;
      const path = template.replace('/api/v1', '').replace('{spaceId}', f.space.split('/')[2]).replace('{deviceId}', f.id).replace(/\{\w+\}/g, 'x');
      const { status } = await w.call(path, jwt, method.toUpperCase(), ['get', 'delete'].includes(method) ? undefined : {});
      if (status !== 403) reached.push(`${method} ${template.replace('/api/v1', '')}`);
      expect(security.some((s) => s.OAuth), template).toBe(status !== 403);
    }
  expect(reached.sort()).toEqual(['get /devices', 'get /devices/{deviceId}', 'get /devices/{deviceId}/live', 'get /devices/{deviceId}/state', 'get /spaces', 'get /spaces/{spaceId}/devices', 'post /devices/{deviceId}/commands', 'post /devices/{deviceId}/stop']);
});

it('never does more than its grant, nor more than the person may do at that moment', async () => {
  const { w } = b;
  const f = await w.fixture();
  const vera = await w.join(f, 'vera', { ...grant, sound: true, maxIntensity: 50 });
  const { jwt } = await connect(f, { jwt: vera, scope: 'vibrate shock', limits: { ...grant, shock: true, maxIntensity: 40 } });
  const send = async (command, status = 200) => w.json(f.device + '/commands', jwt, 'POST', { ...buzz, ...command }, status);
  const may = (next) => w.json(f.device + '/grants/vera', owner, 'PUT', { ...grant, ...next });
  expect(await send({ intensity: 90 })).toMatchObject({ requestedLevel: 40 });
  // She may use sound and it did not get it. It got shock and she may not use it.
  expect(await send({ mode: 'sound' }, 403)).toEqual({ error: 'mode_denied' });
  expect(await send({ mode: 'shock' }, 403)).toEqual({ error: 'mode_denied' });
  await may({ maxIntensity: 7 });
  expect(await send({ intensity: 90 })).toMatchObject({ requestedLevel: 7 });
  await may({ paused: true });
  expect(await send({}, 403)).toEqual({ error: 'paused' });
  await may({});
  await send({});
  await w.json(f.device, owner, 'PATCH', { paused: true });
  expect(await send({}, 403)).toEqual({ error: 'paused' });
  await w.json(f.device, owner, 'PATCH', { paused: false });
  await w.json(f.device + '/grants/vera', owner, 'DELETE', undefined, 204);
  expect(await send({}, 404)).toEqual({ error: 'device_not_found' });
});

it('holds back what the owner authorised while the device is paused', async () => {
  const { w } = b;
  const f = await w.fixture();
  const { jwt } = await connect(f);
  await w.json(f.device, owner, 'PATCH', { paused: true });
  expect(await w.json(f.device + '/commands', jwt, 'POST', buzz, 403)).toEqual({ error: 'paused' });
  await w.json(f.device + '/commands', owner, 'POST', buzz);
});

it('has the vibration before a shock that the owner asks everyone for, also when the owner authorised it', async () => {
  const { w } = b;
  const f = await w.fixture();
  const { jwt } = await connect(f);
  await w.json(f.device, owner, 'PATCH', { warn: 600 });
  expect((await w.json(f.device, jwt)).grant).toMatchObject({ warn: 600 });
});

for (const [what, end] of [
  ['is revoked', async (w, f) => w.json(`${f.device}/integrations/${(await w.json(f.device + '/integrations'))[0].id}`, owner, 'DELETE', undefined, 204)],
  ['disconnects by itself', (w, f, { client, jwt }) => form('/oauth/revoke', { client_id: client.client_id, token: jwt })],
  ['was authorised by someone who is removed', (w, f) => w.json(f.space + '/members/vera', owner, 'DELETE', undefined, 204)],
])
  it(`stops at once a live hold of an integration that ${what}`, async () => {
    const { w } = b;
    const f = await w.linked();
    const vera = await w.join(f, 'vera', grant);
    const program = await connect(f, { jwt: vera });
    const s = await w.live(f, program.jwt);
    s.hold(20);
    await until(() => b.outputs().length);
    const asked = Date.now();
    await end(w, f, program);
    await until(() => b.stops().length);
    expect(b.stops()[0].at - asked).toBeLessThan(500);
    await until(() => s.closed() === 4403);
    s.freeze();
    const count = b.outputs().length;
    await sleep(1200);
    expect(b.outputs()).toHaveLength(count);
    expect((await w.call(f.device + '/commands', program.jwt, 'POST', buzz)).ok).toBe(false);
  });

it('goes on with a live socket after a refresh, with the new token', async () => {
  const { w } = b;
  const f = await w.linked();
  const { client, tokens, jwt } = await connect(f);
  const s = await w.live(f, jwt);
  s.hold(20);
  await until(() => b.outputs().length);
  s.send({ type: 'auth', token: (await (await refresh(client, tokens.refresh_token)).json()).access_token });
  await sleep(1300);
  expect(b.stops()).toEqual([]);
  s.send({ type: 'auth', token: (await connect(f)).jwt });
  await until(() => s.closed() === 4401);
  s.freeze();
});

it('shows the owner every integration, to change, switch off and take away, and others only their own', async () => {
  const { w } = b;
  const f = await w.fixture();
  const other = await b.another(f, 'Other', 'openshock');
  const vera = await w.join(f, 'vera', grant);
  await w.json(`/devices/${other.id}/grants/vera`, owner, 'PUT', grant);
  const mine = await connect(f);
  const hers = await connect({ id: [f.id, other.id] }, { jwt: vera });
  const list = await w.json(f.device + '/integrations');
  expect(list.map((i) => [i.name, i.mine, i.returnsTo, i.modes])).toEqual([['Lights', true, 'app.example', ['vibrate']], ['Lights', false, 'app.example', ['vibrate']]]);
  const [, theirs] = list;
  expect(await w.json(f.device + '/integrations', vera)).toMatchObject([{ id: theirs.id, mine: true }]);

  const one = `${f.device}/integrations/${theirs.id}`;
  await refused(await w.call(one + '/grant', vera, 'PUT', grant), 'device_not_found', 404);
  await refused(await w.call(one + '/grant', owner, 'PUT', { ...grant, shock: true }), 'not_asked');
  await w.json(one + '/grant', owner, 'PUT', { ...grant, paused: true });
  expect(await w.json(f.device + '/commands', hers.jwt, 'POST', buzz, 403)).toEqual({ error: 'paused' });
  await w.json(`/devices/${other.id}/commands`, hers.jwt, 'POST', buzz);
  // A pause changes nothing else, whatever whoever asks for it had read.
  await w.json(one + '/grant', owner, 'PUT', { ...grant, maxIntensity: 7 });
  expect(await w.json(one + '/grant', owner, 'PATCH', { paused: true })).toEqual({ ...theirs, grant: { ...grant, maxIntensity: 7, paused: true } });
  expect(await w.json(f.device + '/commands', hers.jwt, 'POST', buzz, 403)).toEqual({ error: 'paused' });
  expect(await w.json(one + '/grant', owner, 'PATCH', { paused: false })).toEqual({ ...theirs, grant: { ...grant, maxIntensity: 7 } });
  await w.json(f.device + '/commands', hers.jwt, 'POST', buzz);
  await refused(await w.call(one + '/grant', vera, 'PATCH', { paused: true }), 'device_not_found', 404);
  await refused(await w.call(`${f.device}/integrations/${list[0].id}`, vera, 'DELETE'), 'integration_not_found', 404);
  await w.json(one, owner, 'DELETE', undefined, 204);
  expect(await w.json('/devices', hers.jwt)).toEqual([]);
  expect(await works(f, mine.jwt)).toBe(200);
});

it('says which ones asked for the MCP server, and nothing of the ones that did not', async () => {
  const { w } = b;
  const f = await w.fixture();
  const client = await register({ client_name: 'Assistant' });
  await connect(f, { client, resource: origin + '/mcp' });
  await connect(f, { client: await register({ client_name: 'Rest' }), resource: origin + '/api/v1' });
  await connect(f, { client: await register({ client_name: 'Silent' }) });
  const list = async () => (await w.json(f.device + '/integrations')).map((i) => [i.name, i.mcp]);
  expect(await list()).toEqual([['Assistant', true], ['Rest', false], ['Silent', false]]);
  // Asked again, the new answer counts.
  await connect(f, { client });
  expect(await list()).toEqual([['Assistant', false], ['Rest', false], ['Silent', false]]);
});

it('leaves nothing behind when the person or the space goes away', async () => {
  const { w } = b;
  await w.db.prepare('DELETE FROM oauth_authorizations').run();
  const count = async () => Promise.all(['authorizations', 'grants', 'codes', 'tokens'].map((t) => w.db.prepare(`SELECT COUNT(*) AS n FROM oauth_${t}`).first('n')));
  const f = await w.fixture();
  await connect(f, { jwt: await w.join(f, 'leaves', grant) });
  expect(await count()).toEqual([1, 1, 1, 1]);
  await w.json(f.space + '/members/leaves', owner, 'DELETE', undefined, 204);
  expect((await count())[1]).toBe(0);
  await w.db.prepare("DELETE FROM users WHERE id='leaves'").run();
  expect(await count()).toEqual([0, 0, 0, 0]);
  await connect(f);
  await w.json(f.space, owner, 'DELETE', undefined, 204);
  expect((await count())[1]).toBe(0);
});

it('takes everything of a person with their account, what their integrations did included', async () => {
  const { w } = b;
  const f = await w.fixture();
  const id = 'https://gone.example/client.json';
  const document = { client_id: id, redirect_uris: [HOME] };
  w.provider.documents[id] = () => Response.json(document);
  const jwt = await w.join(f, 'departs', grant);
  const program = await connect(f, { jwt, client: document });
  await w.json(f.device + '/commands', program.jwt, 'POST', buzz);
  await w.json('/me', program.jwt, 'DELETE', undefined, 403);
  await w.json('/me', jwt, 'DELETE', undefined, 204);
  expect(await works(f, program.jwt)).toBe(401);
  for (const table of ['audit_log', 'rate_limits', 'oauth_authorizations', 'oauth_grants', 'users'])
    expect(JSON.stringify((await w.db.prepare(`SELECT * FROM ${table}`).all()).results), table).not.toContain('departs');
});

it('forgets every day what has ended, and keeps what is in use', async () => {
  const { w } = b;
  const f = await w.fixture();
  await w.db.batch(['authorizations', 'clients'].map((t) => w.db.prepare('DELETE FROM oauth_' + t)));
  const used = await connect(f);
  const over = await connect(f, { jwt: await w.join(f, 'idle', grant) });
  await register();
  await w.db.prepare('UPDATE oauth_tokens SET expiresAt=1 WHERE authorizationId=(SELECT id FROM oauth_authorizations WHERE clientId=?)').bind(over.client.client_id).run();
  await w.db.prepare('UPDATE oauth_clients SET createdAt=1').run();
  await w.db.prepare('UPDATE oauth_codes SET expiresAt=1').run();
  await (await w.mf.getWorker()).scheduled({ cron: '17 4 * * *' });
  const left = async (what) => (await w.db.prepare(what).all()).results.map((r) => Object.values(r)[0]);
  expect(await left('SELECT clientId FROM oauth_authorizations')).toEqual([used.client.client_id]);
  expect((await left('SELECT id FROM oauth_clients')).sort()).toEqual([used.client.client_id, over.client.client_id].sort());
  expect(await left('SELECT hash FROM oauth_codes')).toEqual([]);
  expect(await works(f, used.jwt)).toBe(200);
});
