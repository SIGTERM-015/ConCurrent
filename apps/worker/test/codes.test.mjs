import { createHash } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { codesIn, saysCode } from './codes.mjs';
import { grant, setup, sleep, token, until } from './faults.mjs';
import { origin, startWorker } from './worker.mjs';

// The code of an invitation is all that it takes to use a link or a key. Whoever has a copy of all that is stored, and not the
// secrets of the Worker, has none.
const owner = token('owner');
const all = { ...grant, shock: true, warn: 600 };
const vibrate = { mode: 'vibrate', intensity: 10, durationMs: 300 };
const shock = { ...vibrate, mode: 'shock' };
const b = setup();
const { stored, old, status, preview } = codesIn(b);
let w, db, json, call;
beforeAll(() => void ({ w, db, json, call } = b));

const mcp = (key, name, args) =>
  w.mf.dispatchFetch(origin + '/mcp', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
const send = async (f, who, command = vibrate) => (await json(f.device + '/commands', who, 'POST', command), await b.quiet(f));
it('nothing that is stored has the code of a link or a key, whatever was done with it', async () => {
  const f = await w.linked();
  const [link, key, person, revoked] = [await w.invite(f, { kind: 'guest', name: 'Party', grant: all }), await w.invite(f, { kind: 'key', grant }), await w.invite(f, { kind: 'member', grant }), await w.invite(f, { kind: 'guest', grant })];
  const [guest, program] = ['cg_' + link.code + '_ana', 'cc_sk_' + key.code];
  const vera = token('vera');
  await json(f.space + '/invitations/' + revoked.id, owner, 'DELETE', undefined, 204);
  expect([await preview(link.code), await preview(person.code), await preview(revoked.code)]).toEqual([200, 200, 404]);
  await json('/invitations/' + person.code + '/accept', vera, 'POST');
  // Over REST, with a warning before the shock, over MCP, and what is refused.
  await send(f, guest, shock);
  await send(f, program);
  for (const [name, args] of [['list_devices', {}], ['send_command', { ...vibrate, deviceId: f.id }], ['stop', { deviceId: f.id }]]) expect((await mcp(program, name, args)).status).toBe(200);
  await json(f.device + '/commands', program, 'POST', shock, 403);
  for (const who of [guest, program]) {
    await json('/me', who);
    expect(await status(f.device + '/keys', who, 'POST')).toBe(403);
    expect(await status('/oauth/request', who)).toBe(403);
    expect(await status(f.device + '/webhooks', who)).toBe(404);
  }
  // In the middle of an output, with its socket open.
  const s = await w.live(f, guest);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  const now = await stored(f.id);
  expect(now).toContain('guest:' + link.id + ':ana');
  for (const { code } of [link, key, person, revoked]) expect(saysCode(now, code)).toBe(false);
  s.lift();
  s.close();
  // One that is wrong is written nowhere either.
  expect(await status('/me', 'cg_ABCD-EFGH-JKMN')).toBe(401);
  expect(saysCode(await stored(f.id), 'ABCD-EFGH-JKMN')).toBe(false);
});

it('what is stored opens nothing by itself, and only its owner reads the code', async () => {
  const f = await w.fixture();
  const [link, key, person] = [await w.invite(f, { kind: 'guest', grant }), await w.invite(f, { kind: 'key', grant }), await w.invite(f, { kind: 'member', grant })];
  for (const { id, code } of [link, key, person]) {
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    // With the code alone, and without the secret, nobody can tell which row it is.
    for (const text of [code, 'concurrent:invitation:' + code]) expect(id).not.toBe(createHash('sha256').update(text).digest('hex'));
    const { sealed } = await db.prepare('SELECT sealed FROM invitations WHERE id=?').bind(id).first();
    for (const text of [id, id.toUpperCase(), sealed]) {
      for (const prefix of ['cg_', 'cc_sk_']) expect(await status('/me', prefix + text)).toBe(401);
      expect(await preview(encodeURIComponent(text))).toBe(404);
      expect(await status('/invitations/' + encodeURIComponent(text) + '/accept', token('vera'), 'POST')).toBe(404);
    }
  }
  expect((await json(f.space + '/invitations')).map(({ id, code }) => [id, code])).toEqual([person, key, link].map(({ id, code }) => [id, code]));
  await json(f.space + '/invitations', 'cg_' + link.code, 'GET', undefined, 404);

  // What is sealed is of its row. In another it says nothing, and the link goes on.
  await db.prepare('UPDATE invitations SET sealed=(SELECT sealed FROM invitations WHERE id=?) WHERE id=?').bind(key.id, link.id).run();
  expect((await json(f.space + '/invitations')).at(-1)).toEqual({ ...link, code: null });
  expect(await json(f.space + '/invitations/' + link.id, owner, 'PATCH', { paused: true })).toEqual({ ...link, code: null, grant: { ...grant, paused: true } });
  expect(await status('/me', 'cg_' + link.code)).toBe(200);
  await json(f.space + '/invitations/' + link.id, owner, 'DELETE', undefined, 204);
  expect(await status('/me', 'cg_' + link.code)).toBe(401);
});

it('one from before goes on as it was: its permission, its people, its history, and the end of one that was revoked', async () => {
  const f = await w.linked();
  const path = f.space + '/invitations';
  const [link, key, person, revoked] = [await old(f, { kind: 'guest', name: 'Party', grant: all }), await old(f, { kind: 'key', name: 'Bot' }), await old(f, { kind: 'member', name: 'Vera' }), await old(f, { kind: 'guest' })];
  await db.prepare('UPDATE invitations SET revoked=1 WHERE id=?').bind(revoked).run();
  expect((await json(path)).map(({ id, code, name }) => [id, code, name])).toEqual([[person, person, 'Vera'], [key, key, 'Bot'], [link, link, 'Party']]);
  expect([await preview(link), await preview(person), await preview(key), await preview(revoked)]).toEqual([200, 200, 404, 404]);
  expect(await status('/me', 'cg_' + revoked)).toBe(401);
  await json(path + '/' + revoked, owner, 'DELETE', undefined, 204);
  await json('/invitations/' + person + '/accept', token('vera'), 'POST');
  expect((await json(f.device, token('vera'))).grant).toEqual(grant);
  await json('/invitations/' + person + '/accept', token('leo'), 'POST', undefined, 410);

  await send(f, 'cg_' + link + '_ana');
  await send(f, 'cc_sk_' + key);
  expect((await json(f.device + '/history')).uses.map(({ who, name }) => [who, name])).toEqual([['key', 'Bot'], ['guest', 'Party']]);
  // The history has the id that it gets, so that nothing has to be put right there later.
  const { results } = await db.prepare('SELECT actor FROM audit_log WHERE deviceId=?').bind(f.id).all();
  expect(results.map(({ actor }) => actor)).toEqual([expect.stringMatching(/^guest:[0-9a-f]{64}:ana$/), expect.stringMatching(/^guest:[0-9a-f]{64}:$/)]);

  expect((await json('/me', 'cg_' + link + '_ana')).actor).toEqual({ kind: 'guest', id: link, visitor: 'ana', space: f.space.split('/').pop(), expires: Number.MAX_SAFE_INTEGER });

  const s = await w.live(f, 'cg_' + link);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  expect(await json(path + '/' + link, owner, 'PUT', { grant: { ...grant, maxIntensity: 5 } })).toMatchObject({ id: link, code: link, grant: { maxIntensity: 5 } });
  await until(() => s.last()?.requestedLevel === 5);
  expect(await json(path + '/' + key, owner, 'PATCH', { paused: true })).toMatchObject({ grant: { paused: true } });
  await json(f.device + '/commands', 'cc_sk_' + key, 'POST', vibrate, 403);
  await json(path + '/' + link, owner, 'DELETE', undefined, 204);
  expect(await until(() => s.closed())).toBe(4403);
  s.freeze();
  expect(await status('/me', 'cg_' + link)).toBe(401);
});

it.each(['', 'short'])('with the secret "%s" the ones from before go on, a stop included, and no new one is made', async (GUEST_TOKEN_SECRET) => {
  const bad = await startWorker({ GUEST_TOKEN_SECRET });
  const f = await bad.fixture();
  const [link, revoked] = [await old(f, { kind: 'guest' }, bad.db), await old(f, { kind: 'guest' }, bad.db)];
  await bad.db.prepare('UPDATE invitations SET revoked=1 WHERE id=?').bind(revoked).run();
  await bad.json(f.device + '/commands', 'cg_' + link, 'POST', vibrate);
  await bad.json(f.device + '/stop', 'cg_' + link, 'POST');
  await bad.json('/me', 'cg_' + revoked, 'GET', undefined, 401);
  expect(await bad.json(f.space + '/invitations', owner, 'POST', { kind: 'guest', devices: [f.id], grant }, 503)).toEqual({ error: 'signing_unavailable' });
  expect((await bad.json(f.space + '/invitations')).map(({ code }) => code)).toEqual([link]);
  await bad.dispose();
});

it.each(['new', 'from before'])('a session keeps no code of a link that used up its stops and its rows (%s)', async (when) => {
  // Its hub is not there from the start: that it was holds for a while.
  w.provider.gateway = 404;
  const f = await w.linked('openshock');
  const code = when === 'new' ? (await w.invite(f, { kind: 'guest', grant: { ...grant, vibrate: false } })).code : await old(f, { kind: 'guest', grant: { ...grant, vibrate: false } });
  const guest = (i) => `cg_${code}_visitor${i % 3}`;
  // More than it may, of what is counted: stops of nothing, commands that are refused, and looking for a hub that is not there.
  w.provider.gateway = 404;
  const s = await w.live(f, guest(0));
  for (let i = 0; i < 30; i++) {
    await json(f.device + '/stop', guest(i), 'POST');
    await json(f.device + '/commands', guest(i), 'POST', vibrate, 403);
    if (i < 8) s.send({ type: 'ready' }), await json(f.device, guest(i));
  }
  expect(b.stops().length).toBeLessThanOrEqual(8);
  const kept = (await w.faults({ kept: f.id })).kept;
  // All of them count as one, by the id of the link.
  for (const word of ['stop ', 'look ', '']) expect(kept).toMatch(new RegExp(`"${word}guest:[0-9a-f]{64}"`));
  expect(saysCode(kept, code)).toBe(when === 'from before' && kept.includes(`"id":"${code}"`));
  s.close();
  await expect.poll(async () => saysCode((await w.faults({ kept: f.id })).kept, code), { timeout: 5000 }).toBe(false);
});

it('whoever the release before let in goes on here, and is written without the code', async () => {
  const f = await w.fixture();
  const code = await old(f, { kind: 'guest', name: 'Party' });
  const actors = async () => (await db.prepare('SELECT actor,who FROM audit_log WHERE deviceId=? ORDER BY id').bind(f.id).all()).results;
  // Its Worker answers for a while in a deploy, and hands over what it knows of a link.
  const actor = { kind: 'guest', id: code, visitor: 'leo', space: f.space.split('/').pop(), expires: Number.MAX_SAFE_INTEGER };
  expect(await w.faults({ order: { client: { device: f.id, actor, socket: null }, command: vibrate } })).toMatchObject({ ok: true });
  await b.quiet(f);
  expect(await w.faults({ order: { client: { device: f.id, actor, socket: null }, command: { mode: 'stop' } } })).toMatchObject({ ok: true });
  expect(await actors()).toEqual(Array(2).fill({ actor: expect.stringMatching(/^guest:[0-9a-f]{64}:leo$/), who: 'guest' }));

  const s = await w.live(f, 'cg_' + code + '_ana');
  await w.faults({ asBefore: { device: f.id, code } });
  const { instance } = await w.faults({ instance: f.id });
  // The session sleeps after some 10 s, and its sockets stay. What wakes it is a new one, with the code of this release.
  await sleep(13_000);
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  expect((await w.faults({ instance: f.id })).instance).not.toBe(instance);
  s.lift();
  await b.quiet(f);
  expect((await actors()).at(-1)).toEqual({ actor: expect.stringMatching(/^guest:[0-9a-f]{64}:ana$/), who: 'guest' });
  expect(s.closed()).toBe(undefined);
  s.close();
  // What it had counted by the code is by the id now, and is stored like that the next time that it counts.
  await json(f.device + '/stop', 'cg_' + code, 'POST');
  await json(f.device + '/stop', 'cg_' + code, 'POST');
  await expect.poll(async () => saysCode((await w.faults({ kept: f.id })).kept.replace(/\["warned",.*?\]\]\]/, ''), code), { timeout: 5000 }).toBe(false);
}, 40_000);
