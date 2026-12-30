import { expect, it } from 'vitest';
import { grant, setup, token } from './faults.mjs';
import { endless, HOME, never, theirs, TOKEN } from './server.mjs';
import { uuid } from './worker.mjs';

const b = setup();
const { heard, say, publish, store, linked, send } = theirs(b);

it('everything of that account goes to its server, and nothing to another', async () => {
  const { w } = b;
  const f = await linked();
  // Before anything was known of it, it was asked without the token.
  expect(heard[0]).toEqual(['GET', HOME + '/1', null]);
  expect(await w.json(f.space + '/connections')).toEqual([{ ...f.connection, server: HOME, deviceIds: [f.id] }]);
  expect(await w.json(f.space + '/connections/' + f.connection.id + '/shockers')).toEqual([{ remoteId: uuid, name: 'Collar', shared: false, number: 777, problem: null }]);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: { shocker: 777, model: 'petrainer' } });
  expect(await send(f)).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  await w.json(f.device + '/stop', w.owner, 'POST');
  await w.json('/devices');
  expect(new Set(heard.slice(1).map(([method, url]) => method + ' ' + url))).toEqual(
    new Set(['GET /1/shockers/own', 'GET /1/shockers/shared', 'GET /1/shockers/' + uuid, 'GET /2/devices/' + uuid + '/lcg', 'POST /2/shockers/control'].map((r) => r.replace(' ', ' ' + HOME))),
  );
  expect(heard.slice(1).every(([, , token]) => token === TOKEN)).toBe(true);
  // What stands in for the one of OpenShock heard nothing.
  expect([w.provider.calls, w.provider.looks]).toEqual([[], 0]);
});

it('an account without a server goes on as before', async () => {
  const { w } = b;
  publish();
  const f = await w.linked('openshock');
  expect(await w.json(f.space + '/connections')).toMatchObject([{ server: null }]);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: { shocker: 12345, model: 'caixianlin' } });
  await send(f);
  expect(b.outputs()).toMatchObject([{ target: 'openshock' }]);
  expect(heard).toEqual([]);
});

it('keeps the address and the token sealed, and shows only the address, to the owner', async () => {
  const { w } = b;
  const f = await linked();
  const row = JSON.stringify(await w.db.prepare('SELECT * FROM connections WHERE id=?').bind(f.connection.id).first());
  for (const secret of [TOKEN, 'shock.example']) expect(row).not.toContain(secret);
  expect(JSON.stringify([f.connection, await w.json(f.space + '/connections')])).not.toContain(TOKEN);
  expect((await w.call(f.space + '/connections', await w.join(f, 'vera', grant))).status).toBe(404);
  await w.db.prepare("UPDATE connections SET ciphertext='x.y' WHERE id=?").bind(f.connection.id).run();
  expect(await w.json(f.space + '/connections')).toMatchObject([{ id: f.connection.id, server: null }]);
});

it('takes only a public https name that is not this server, as its origin', async () => {
  const { w } = b;
  publish();
  const f = await w.fixture();
  for (const server of ['http://shock.example', 'https://127.0.0.1', 'https://169.254.169.254', 'https://[::1]', 'https://2130706433', 'https://localhost', 'https://db.internal', 'https://nas.local', 'https://shock.example.', 'ftp://shock.example', 'shock.example', ''])
    expect(await store(f, server || ' ', 400), server).toEqual({ error: 'invalid_body' });
  expect(heard).toEqual([]);
  expect(await store(f, HOME + '/some/path?x=1#y')).toMatchObject({ server: HOME });
  const pishock = { label: 'Mine', account: { kind: 'pishock', username: 'ada', apiKey: 'key', server: HOME } };
  await w.json(f.space + '/connections', w.owner, 'POST', pishock, 400);
});

it('does not call itself', async () => {
  const { w } = b;
  publish();
  // The name of this server, for whoever came in by it.
  const at = 'https://control.example';
  const f = await w.fixture();
  const response = await w.mf.dispatchFetch(at + '/api/v1' + f.space + '/connections', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token('owner', { azp: at }), 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: 'Mine', account: { kind: 'openshock', apiToken: TOKEN, server: at + ':8443' } }),
  });
  expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_server' }]);
  expect(w.provider.reads).toEqual([]);
});

it.each([
  ['another page', () => new Response('<html>' + TOKEN), 'OpenShock is not at this address'],
  ['another program', () => Response.json({ message: 'Hello' }), 'OpenShock is not at this address'],
  ['nothing there', () => new Response('secret of the inside', { status: 404 }), 'OpenShock is not at this address'],
  ['a redirect', () => new Response(null, { status: 302, headers: { Location: 'https://inside.example/1' } }), 'OpenShock is not at this address'],
  ['an answer that is too long', () => new Response('{"message":"OpenShock","x":"' + 'x'.repeat(300_000) + '"}'), 'OpenShock is not at this address'],
  ['an answer that never ends', endless, 'OpenShock did not answer'],
  ['no answer', never, 'OpenShock did not answer'],
])('refuses %s with a clear error, before the token goes there', async (_, answer, detail) => {
  const { w } = b;
  publish();
  say('/1', answer);
  say('/1', () => Response.json({ message: 'OpenShock' }), 'https://inside.example');
  const f = await w.fixture();
  const asked = Date.now();
  expect(await store(f, HOME, 502)).toEqual({ error: 'provider_error', detail });
  expect(Date.now() - asked).toBeLessThan(4000);
  expect(heard).toEqual([['GET', HOME + '/1', null]]);
  expect(await w.json(f.space + '/connections')).toEqual([]);
});

it('never follows a redirect with the token, and never shows what a server answers', async () => {
  const { w } = b;
  const f = await linked();
  const away = () => new Response(TOKEN, { status: 307, headers: { Location: 'https://inside.example/2/shockers/control' } });
  for (const path of ['/2/shockers/control', '/1/shockers/own', '/1/shockers/' + uuid]) say(path, away);
  say('/2/shockers/control', () => Response.json({}), 'https://inside.example');
  const failures = [await send(f, 300, 502), await w.json(f.space + '/connections/' + f.connection.id + '/shockers', w.owner, 'GET', undefined, 502)];
  expect(failures).toEqual([{ error: 'send_failed', detail: 'OpenShock request failed (HTTP 307)' }, { error: 'provider_error', detail: 'OpenShock request failed (HTTP 307)' }]);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: null });
  expect(w.provider.reads.filter((url) => !url.startsWith(HOME))).toEqual([]);
  expect(JSON.stringify([w.log, failures])).not.toContain(TOKEN);
});

it('asks a limited number of servers a minute', async () => {
  const { w } = b;
  publish();
  const f = await w.fixture();
  say('/1', () => new Response(null, { status: 404 }));
  const answers = [];
  for (let i = 0; i < 32; i++) answers.push((await w.call(f.space + '/connections', w.owner, 'POST', { label: 'x', account: { kind: 'openshock', apiToken: 't', server: HOME } })).status);
  expect(answers.at(-1)).toBe(429);
  // One of OpenShock is no address of anybody.
  await store(f, undefined);
});
