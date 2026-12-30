import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { phone } from './cable.mjs';
import { grant, setup, sleep, token, until } from './faults.mjs';
import { ask, linkTo, make, onHub, PONG, RADIO, start, VERSION } from './hub.mjs';
import { origin } from './worker.mjs';

// A hub with OpenShock that has this server as its own, with no account in between.
const b = setup();
const send = (f, more = {}, status = 200) => b.w.json(f.device + '/commands', b.w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300, ...more }, status);
const cable = (f, more = RADIO, status = 201) => b.w.json(f.device + '/keys', b.w.owner, 'POST', { name: 'Pixel', cable: more }, status);
const seen = (f, made) => b.w.json(`${f.space}/hubs/${made.id}`);
const online = (f, is = true) => expect.poll(async () => (await b.w.json(f.device)).ways.find(({ way }) => way === 'wifi').online).toBe(is);

it('its owner makes it, and it comes with what it gets over its cable: an address and a token', async () => {
  const { w } = b;
  const f = await w.fixture('openshock');
  const made = await make(w, f, undefined, 'Living room');
  expect(made).toMatchObject({ kind: 'openshock', label: 'Living room', server: null, hub: true, deviceIds: [] });
  expect(await seen(f, made)).toEqual({ online: false, firmware: null, pending: true });

  const version = await ask(w, '/1');
  expect(await version.json()).toEqual({ message: 'ConCurrent', data: { version: 'dev', commit: '', currentTime: expect.any(String) } });
  const hub = await start(w, made.secret);
  expect(hub.self).toEqual({ data: { id: made.id, name: 'Living room', shockers: [] } });
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: false });
  await until(() => hub.pings() > 0);

  const view = await linkTo(w, f, made);
  expect(view).toMatchObject({ linked: true, online: true, shocker: 2244, ways: [{ way: 'wifi', online: true, hub: true }] });
  const { secret: _, ...listed } = made;
  expect(await w.json(f.space + '/connections')).toEqual([{ ...listed, deviceIds: [f.id] }]);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: RADIO });

  hub.ws.close(1000);
  await expect.poll(() => seen(f, made)).toEqual({ online: false, firmware: VERSION, pending: false });
});

it('a command goes to the shocker by its number and ends with a stop that the hub read', async () => {
  const { f, hub } = await onHub(b.w);
  expect(await send(f, { mode: 'sound', intensity: 35 })).toMatchObject({ way: 'wifi', mode: 'sound', acknowledgedLevel: 35 });
  await b.quiet(f);
  expect(hub.orders).toMatchObject([
    { ...RADIO, mode: 'sound', intensity: 35, ms: 300 },
    { ...RADIO, mode: 'stop', intensity: 0, ms: 300 },
  ]);
  expect(await b.w.json(f.device + '/state')).toMatchObject({ stopUnconfirmed: false });
});

it('a hold goes in pulses of a second every 600 ms, a new level at once, and a release stops it', async () => {
  const { f, hub } = await onHub(b.w);
  const s = await b.w.live(f);
  s.hold(20);
  await until(() => hub.pulses().length === 4);
  const pulses = hub.pulses();
  expect(pulses.map(({ ms }) => ms)).toEqual([1000, 1000, 1000, 1000]);
  expect(pulses[3].came - pulses[0].came).toBeGreaterThanOrEqual(1750);
  expect(pulses[3].came - pulses[0].came).toBeLessThan(2200);
  const asked = Date.now();
  s.hold(60, 'shock');
  await until(() => hub.pulses().some(({ mode, intensity }) => mode === 'shock' && intensity === 60));
  expect(hub.pulses().at(-1).came - asked).toBeLessThan(300);
  s.lift();
  await until(() => hub.stops().length);
  await sleep(800);
  expect(hub.orders.at(-1).mode).toBe('stop');
  s.close();
});

it('the permission of somebody holds here as on any other way', async () => {
  const { f, hub } = await onHub(b.w);
  const vera = await b.w.join(f, 'vera', grant);
  await b.w.json(f.device + '/commands', vera, 'POST', { mode: 'vibrate', intensity: 90, durationMs: 300 });
  expect(hub.orders[0]).toMatchObject({ mode: 'vibrate', intensity: 30 });
  expect(await b.w.json(f.device + '/commands', vera, 'POST', { mode: 'shock', intensity: 5, durationMs: 300 }, 403)).toEqual({ error: 'mode_denied' });
  expect((await b.w.call(`${f.space}/connections`, vera)).status).toBe(404);
});

it('a hub that is not there is said at once, and one that reads nothing fails without a doubt about its stop', async () => {
  const { w } = b;
  const f = await w.fixture('openshock');
  const made = await make(w, f);
  await linkTo(w, f, made);
  expect(await send(f, {}, 502)).toEqual({ error: 'send_failed', detail: 'The hub is offline' });
  let reads = true;
  const hub = await start(w, made.secret, () => reads);
  expect(await send(f)).toMatchObject({ way: 'wifi' });
  await b.quiet(f);
  reads = false;
  expect(await send(f, {}, 502)).toEqual({ error: 'send_failed', detail: 'The hub did not answer' });
  expect(await w.json(f.device + '/state')).toMatchObject({ stopUnconfirmed: true });
  // After a while without a word it is taken for gone, and the first that it hears when it is back is that stop.
  await until(() => hub.closed() !== undefined, 14_000);
  await online(f, false);
  const back = await start(w, made.secret);
  await until(() => back.stops().length);
  await expect.poll(async () => (await w.json(f.device + '/state')).stopUnconfirmed).toBe(false);
  expect(back.pulses()).toEqual([]);
}, 30_000);

it('USB takes over at once from a hub that loses its Wi-Fi in a hold, and the other way round', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const pixel = await phone(w, f, (await cable(f)).secret);
  const s = await w.live(f);
  s.hold(20, 'vibrate', 200, { way: 'wifi' });
  await until(() => hub.pulses().length === 2);
  const at = Date.now();
  hub.ws.close(1000);
  await until(() => pixel.pulses().length);
  expect(Date.now() - at).toBeLessThan(500);
  await until(() => s.last().way === 'usb');
  s.lift();
  await until(() => pixel.stops().length);

  const back = await start(w, made.secret);
  await online(f);
  s.hold(20);
  await until(() => pixel.pulses().length > 2);
  pixel.ws.close(1000);
  await until(() => back.pulses().length);
  await until(() => s.last().way === 'wifi');
  expect(s.errors()).toEqual([]);
  s.lift();
  await until(() => back.stops().length);
  s.close();
});

it('pairing changes the number on the hub and on every cable, except for a kind that a hub does not take from its server', async () => {
  const { w } = b;
  const { f, hub } = await onHub(w);
  const pixel = await phone(w, f, (await cable(f)).secret);
  const other = { shocker: 40123, model: 'petrainer998dr' };
  expect(await w.json(f.device + '/radio', w.owner, 'PUT', other)).toEqual({ radio: other });
  await until(() => pixel.radios.at(-1)?.shocker === 40123);
  expect(await w.json(f.device + '/radio')).toEqual({ radio: other });
  await send(f, { way: 'wifi' });
  expect(hub.orders.at(0)).toMatchObject({ ...other, mode: 'vibrate' });
  expect(await w.json(f.device + '/radio', w.owner, 'PUT', { shocker: 7, model: 'd80' }, 400)).toEqual({ error: 'invalid_body' });
  expect(await w.json(f.device)).toMatchObject({ shocker: 40123, ways: [{ way: 'usb', online: true }, { way: 'wifi', online: true, hub: true }] });
});

it('the hub and the cable of a device are always of the same shocker', async () => {
  const { w } = b;
  const { f, made } = await onHub(w);
  expect(await cable(f, { shocker: 1, model: 'caixianlin' }, 409)).toEqual({ error: 'other_shocker' });
  const { secret } = await cable(f, { shocker: 2244, model: 'd80' });
  // The kind is the one that the hub has.
  const pixel = await phone(w, f, secret);
  await until(() => pixel.radios.length);
  expect(pixel.radios[0]).toEqual({ type: 'radio', ...RADIO });
  await linkTo(w, f, made, { shocker: 2244, model: 'petrainer' });
  await expect.poll(() => pixel.radios.at(-1)).toMatchObject({ shocker: 2244, model: 'petrainer' });
  await linkTo(w, f, made, { shocker: 5, model: 'petrainer' });
  await until(() => pixel.closed() === 4403);
  expect(await w.json(f.device)).toMatchObject({ shocker: 5, ways: [{ way: 'wifi' }] });
});

it('several shockers of one hub play at the same time, each on its own', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const g = await b.another(f, 'Second', 'openshock');
  await linkTo(w, g, made, { shocker: 9, model: 'petrainer' });
  await Promise.all([send(f, { durationMs: 1500 }), send(g, { durationMs: 1500, intensity: 70 })]);
  await send(g, { mode: 'stop', intensity: undefined, durationMs: undefined });
  await sleep(300);
  expect(hub.stops().map(({ shocker }) => shocker)).toEqual([9]);
  await b.quiet(f);
  expect(hub.pulses().filter(({ shocker }) => shocker === 2244).length).toBeGreaterThanOrEqual(2);
  expect(hub.pulses().every(({ shocker, intensity }) => intensity === (shocker === 9 ? 70 : 20))).toBe(true);
});

it('another token ends the one before and its socket once the hub comes with it, and the hub that is removed is cut off', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const lost = await make(w, f, made.id, 'Bedroom');
  const again = await make(w, f, made.id, 'Bedroom');
  const unused = await make(w, f, made.id, 'Bedroom');
  expect(again).toMatchObject({ id: made.id, label: 'Bedroom', createdAt: made.createdAt, deviceIds: [f.id] });
  // Whoever began this may have left before the hub was told.
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: true });
  await send(f);
  expect(hub.closed()).toBeUndefined();
  expect((await ask(w, '/1/device/self', { DeviceToken: made.secret })).status).toBe(200);
  const next = await start(w, again.secret);
  await until(() => hub.closed() === 1008);
  // The ones from before are over, and a later one is not.
  for (const { secret } of [made, lost]) expect((await ask(w, '/1/device/self', { DeviceToken: secret })).status).toBe(401);
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: true });
  await send(f);
  expect(next.pulses()).toHaveLength(1);
  expect((await ask(w, '/1/device/self', { DeviceToken: unused.secret })).status).toBe(200);
  await until(() => next.closed() === 1008);
  const last = await start(w, unused.secret);
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: false });
  await online(f);
  await w.json(`${f.space}/connections/${made.id}`, w.owner, 'DELETE', undefined, 204);
  await until(() => last.closed() === 1008);
  expect((await ask(w, '/1/device/self', { DeviceToken: unused.secret })).status).toBe(401);
  expect(await w.json(f.device)).toMatchObject({ linked: false, ways: [] });
  expect(await w.json(`${f.space}/hubs/${made.id}`, w.owner, 'GET', undefined, 404)).toEqual({ error: 'not_found' });
});

const DAY = 86_400_000;
const expiry = async ({ id }) => (await b.w.db.prepare('SELECT expiresAt FROM hub_new_tokens WHERE connectionId=? ORDER BY id').bind(id).all()).results.map((row) => row.expiresAt);
/** As if they had been made this long before. */
const age = ({ id }, ms) => b.w.db.prepare('UPDATE hub_new_tokens SET expiresAt=expiresAt-? WHERE connectionId=?').bind(ms, id).run();
const asks = async ({ secret }) => (await ask(b.w, '/1/device/self', { DeviceToken: secret })).status;
const daily = async () => (await b.w.mf.getWorker()).scheduled({ cron: '17 4 * * *' });

it('a token that no hub came with ends after a day, and leaves alone the hub that is there', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const [late, inTime] = [await make(w, f, made.id), await make(w, f, made.id)];
  for (const at of await expiry(made)) expect(Math.abs(at - Date.now() - DAY)).toBeLessThan(60_000);
  await age(made, DAY + 1000);
  for (const path of ['/1/device/self', '/2/device/assignLCG']) expect((await ask(w, path, { DeviceToken: late.secret })).status, path).toBe(401);
  expect((await ask(w, '/2/ws/hub', { 'Device-Token': late.secret, Upgrade: 'websocket' })).status).toBe(401);
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: false });
  await send(f);
  expect(hub.closed()).toBeUndefined();

  // One that is a little younger than a day is good, and once the hub came with it it has no end.
  await age(made, -2 * DAY);
  await age(made, DAY + 60_000);
  await start(w, inTime.secret);
  await until(() => hub.closed() === 1008);
  expect(await expiry(made)).toEqual([]);
  await daily();
  expect(await asks(inTime)).toBe(200);
});

it('the first token of a hub ends after a day too, and the hub gets another one', async () => {
  const { w } = b;
  const f = await w.fixture('openshock');
  const made = await make(w, f);
  await age(made, DAY + 1000);
  expect(await asks(made)).toBe(401);
  await daily();
  expect(await expiry(made)).toEqual([]);
  expect(await w.json(f.space + '/connections')).toMatchObject([{ id: made.id, hub: true }]);
  const again = await make(w, f, made.id);
  await start(w, again.secret);
  expect(await seen(f, made)).toEqual({ online: true, firmware: VERSION, pending: false });
  expect(await asks(made)).toBe(401);
});

it('a token from before the tokens ended has a day more, also one that the old Worker writes meanwhile', async () => {
  const { w } = b;
  const { f, made } = await onHub(w);
  const waiting = await make(w, f, made.id);
  await w.db.prepare('UPDATE hub_new_tokens SET expiresAt=NULL WHERE connectionId=?').bind(made.id).run();
  await daily();
  const [at] = await expiry(made);
  expect(Math.abs(at - Date.now() - DAY)).toBeLessThan(60_000);
  await w.db.prepare('UPDATE hub_new_tokens SET expiresAt=NULL WHERE connectionId=?').bind(made.id).run();
  expect((await seen(f, made)).pending).toBe(true);
  expect(await asks(waiting)).toBe(200);
});

it('goes on with what the Worker of before wrote for days, and that one with what this one did', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  /** Its statements, from 1888fdc. */
  const old = {
    first: (space, id, hash) => w.db.prepare("INSERT INTO connections(id,spaceId,kind,label,createdAt,ciphertext,tokenHash) VALUES (?1,?2,'openshock','Old',?3,'',?4)").bind(id, space, new Date().toISOString(), hash).run(),
    another: (id, hash) => w.db.prepare('INSERT INTO hub_new_tokens(connectionId,hash) VALUES (?,?)').bind(id, hash).run(),
    find: (hash) =>
      w.db.prepare('SELECT id,label,NULL AS newer FROM connections WHERE tokenHash=?1 UNION ALL SELECT c.id,c.label,t.id FROM hub_new_tokens t JOIN connections c ON c.id=t.connectionId WHERE t.hash=?1').bind(hash).first(),
  };
  const secret = () => 'ch_' + randomUUID().replaceAll('-', '') + 'abcd';
  const hash = (text) => createHash('sha256').update(text).digest('hex');
  const [another, first] = [secret(), secret()];
  await old.another(made.id, hash(another));
  const id = randomUUID();
  await old.first(f.space.split('/')[2], id, hash(first));
  // The new one is back, and its clean-up runs before those hubs come.
  await daily();
  await daily();
  expect(hub.closed()).toBeUndefined();
  await start(w, another);
  await until(() => hub.closed() === 1008);
  await start(w, first);
  expect(await seen(f, { id })).toEqual({ online: true, firmware: VERSION, pending: false });

  const mine = await make(w, f);
  expect(await old.find(hash(mine.secret))).toEqual({ id: mine.id, label: 'Hub', newer: expect.any(Number) });
  // Another one from there, for a hub of this one that never came.
  const more = secret();
  await old.another(mine.id, hash(more));
  await start(w, more);
  expect(await asks(mine)).toBe(401);
});

it('a hub that connects twice has one socket, and the space and the account of its owner take it with them', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const second = await start(w, made.secret);
  await until(() => hub.closed() === 1000);
  await send(f);
  expect([hub.orders.length, second.orders.length > 0]).toEqual([0, true]);
  await b.quiet(f);
  await w.json(f.space, w.owner, 'DELETE', undefined, 204);
  await until(() => second.closed() === 1008);

  const ada = token('ada');
  const space = await w.json('/spaces', ada, 'POST', { name: 'Hers' }, 201);
  const hers = await w.json(`/spaces/${space.id}/hubs/${randomUUID()}`, ada, 'PUT', { name: 'Hub' });
  const third = await start(w, hers.secret);
  await w.json('/me', ada, 'DELETE', undefined, 204);
  await until(() => third.closed() === 1008);
});

it('nobody gets a hub that is not theirs, nor makes one of an account', async () => {
  const { w } = b;
  const { f, made } = await onHub(w);
  const eve = token('eve');
  const space = await w.json('/spaces', eve, 'POST', { name: 'Hers' }, 201);
  expect((await w.call(`/spaces/${space.id}/hubs/${made.id}`, eve, 'PUT', { name: 'Mine' })).status).toBe(404);
  expect((await w.call(`${f.space}/hubs/${made.id}`, eve, 'PUT', { name: 'Mine' })).status).toBe(404);
  expect((await w.call(`${f.space}/hubs/${made.id}`, eve)).status).toBe(404);
  const { id } = await w.json(f.space + '/connections', w.owner, 'POST', { label: 'House', account: { kind: 'openshock', apiToken: 'token' } }, 201);
  expect((await w.call(`${f.space}/hubs/${id}`, w.owner, 'PUT', { name: 'Hub' })).status).toBe(404);
  expect((await w.call(`${f.space}/hubs/${id}`, w.owner)).status).toBe(404);
  expect((await w.call(`${f.space}/hubs/hub`, w.owner, 'PUT', { name: 'Hub' })).status).toBe(400);
  // An account has shockers of its own, a hub has not.
  const g = await b.another(f, 'Second', 'openshock');
  expect(await linkTo(w, g, { id }, RADIO, 400)).toEqual({ error: 'invalid_link' });
  expect(await w.json(g.device + '/link', w.owner, 'PUT', { connectionId: made.id, remoteId: randomUUID() }, 400)).toEqual({ error: 'invalid_link' });
  expect((await w.call(`${f.space}/connections/${made.id}/shockers`, w.owner)).status).toBe(404);
});

it('the token of a hub opens nothing else, and its addresses take no other', async () => {
  const { w } = b;
  const { f, made } = await onHub(w);
  for (const [path, header] of [['/1/device/self', 'DeviceToken'], ['/2/device/assignLCG', 'DeviceToken'], ['/2/ws/hub', 'Device-Token']])
    for (const value of ['', 'the-token-that-it-had-for-openshock', made.secret + 'x', w.owner]) expect((await ask(w, path, { [header]: value, Upgrade: 'websocket' })).status, path).toBe(401);
  expect((await ask(w, '/2/ws/hub', { 'Device-Token': made.secret })).status).toBe(426);
  expect((await w.call('/devices', made.secret)).status).toBe(401);
  expect((await w.call(f.device + '/stop', made.secret, 'POST')).status).toBe(401);
  for (const path of ['/1/shockers/own', '/2/shockers/control']) expect((await w.mf.dispatchFetch(origin + path, { headers: { DeviceToken: made.secret } })).status).toBe(404);
});

it('the hub is found again after its object slept, and it is asked now and then whether it is there', async () => {
  const { f, hub } = await onHub(b.w);
  await until(() => hub.pings() > 0);
  const before = hub.pings();
  await sleep(13_000);
  expect(await send(f)).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect(hub.pings()).toBeGreaterThan(before);
  expect(hub.closed()).toBeUndefined();
}, 30_000);

// What goes wrong

const state = (f) => b.w.json(f.device + '/state');

it('an order counts as read by the answer to the ping behind it, and by no other', async () => {
  const { w } = b;
  let reads = true;
  const { f, made, hub } = await onHub(w, () => reads);
  const g = await b.another(f, 'Second', 'openshock');
  await linkTo(w, g, made, { shocker: 9, model: 'petrainer' });
  await until(() => hub.pings() > 0);
  await send(f);
  await b.quiet(f);
  hub.heard.forEach((what, i) => what !== 'ping' && expect(hub.heard[i + 1], hub.heard.join()).toBe('ping'));

  // Answers that nobody asked for say nothing of what comes later.
  hub.ws.send(PONG);
  hub.ws.send(PONG);
  await sleep(100);
  reads = false;
  const before = hub.orders.length;
  const both = [send(f, {}, undefined), send(g, {}, undefined)].map((answer) => answer.catch((error) => error));
  await until(() => hub.orders.length === before + 2);
  hub.ws.send(PONG);
  const said = await Promise.all(both);
  expect(said.filter((one) => one.acknowledgedLevel === 20)).toHaveLength(1);
});

it('a pulse that got no answer has a stop right behind it, also when USB goes on', async () => {
  const { w } = b;
  let reads = true;
  const { f, hub } = await onHub(w, () => reads);
  const pixel = await phone(w, f, (await cable(f)).secret);
  const s = await w.live(f);
  s.hold(80, 'vibrate', 200, { way: 'wifi' });
  await until(() => hub.pulses().length >= 2);
  reads = false;
  await until(() => pixel.pulses().length, 5000);
  await until(() => hub.orders.at(-1).mode === 'stop', 1000);
  // The phone has it a moment before the server hears so.
  await until(() => s.last().way === 'usb' && s.last().mode === 'vibrate');
  s.lift();
  s.close();
}, 20_000);

it('a pulse that waits when its socket is closed from here has a stop behind it too', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w, () => false);
  await until(() => hub.pings() > 0);
  const answer = send(f, {}, 502);
  await until(() => hub.pulses().length);
  await start(w, made.secret);
  await answer;
  await until(() => hub.closed() !== undefined);
  expect(hub.orders.slice(0, 2)).toMatchObject([{ mode: 'vibrate' }, { ...RADIO, mode: 'stop' }]);
});

it('while an answer is late the hub gets no other pulse, only stops', async () => {
  const { w } = b;
  let reads = true;
  const { f, made, hub } = await onHub(w, () => reads);
  const g = await b.another(f, 'Second', 'openshock');
  await linkTo(w, g, made, { shocker: 9, model: 'petrainer' });
  await until(() => hub.pings() > 0);
  const before = hub.pings();
  reads = false;
  const first = send(f, {}, 502);
  await until(() => hub.stops().length);
  const second = send(g, {}, 502);
  await until(() => hub.stops().some(({ shocker }) => shocker === 9));
  reads = true;
  for (let owed = hub.pings() - before; owed > 0; owed--) hub.ws.send(PONG);
  expect(await Promise.all([first, second])).toEqual(Array(2).fill({ error: 'send_failed', detail: 'The hub did not answer' }));
  expect(hub.pulses().map(({ shocker }) => shocker)).toEqual([2244]);
  // It caught up.
  expect(await send(g)).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect(hub.closed()).toBeUndefined();
}, 20_000);

it('a network that stalls now and then does not cut off a hub whose shockers keep it busy', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w, () => false);
  const devices = [f, await b.another(f, 'Second', 'openshock'), await b.another(f, 'Third', 'openshock')];
  for (const [i, device] of devices.slice(1).entries()) await linkTo(w, device, made, { shocker: 100 + i, model: 'caixianlin' });
  // It answers every ping, so late that with three shockers there is always an answer on its way.
  let read = hub.heard.length;
  let free = 0;
  let stalled = 0;
  const answer = async () => {
    free = Math.max(free, Date.now() + 700, stalled);
    await sleep(free - Date.now());
    if (hub.closed() === undefined) hub.ws.send(PONG);
  };
  for (let owed = hub.pings(); owed > 0; owed--) void answer();
  hub.ws.addEventListener('message', () => hub.heard[read++] === 'ping' && void answer());
  const people = await Promise.all(devices.map((device) => w.live(device)));
  let on = true;
  const holds = people.map(async (s, i) => {
    await sleep(i * 230);
    for (let errors = 0; on; await sleep(200)) {
      if (s.errors().length > errors) s.lift();
      errors = s.errors().length;
      s.send({ type: 'hold', level: 20, mode: 'vibrate' });
    }
  });
  await sleep(2500);
  stalled = Date.now() + 2200;
  await sleep(11_500);
  const before = hub.pulses().length;
  expect(before).toBeGreaterThan(20);
  stalled = Date.now() + 2200;
  await sleep(6000);
  expect(hub.closed()).toBeUndefined();
  expect(hub.pulses().length).toBeGreaterThan(before + 5);
  on = false;
  await Promise.all(holds);
  for (const s of people) s.close();
}, 35_000);

it('a hub that owes an answer for good is cut off, and works again when it is back', async () => {
  const { w } = b;
  let lose = 0;
  const { f, made, hub } = await onHub(w, () => lose-- !== 1);
  await until(() => hub.pings() > 0);
  await send(f);
  await b.quiet(f);
  lose = 1;
  const began = Date.now();
  while (hub.closed() === undefined && Date.now() - began < 18_000) {
    await w.call(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 });
    await sleep(200);
  }
  expect(hub.closed()).toBe(1011);
  const back = await start(w, made.secret);
  await online(f);
  expect(await send(f)).toMatchObject({ way: 'wifi', acknowledgedLevel: 20 });
  expect(back.pulses()).toHaveLength(1);
}, 30_000);

it('the object of the hub restarts in a hold, and the hub gets a stop when it is back', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => hub.pulses().length >= 2);
  await w.faults({ hubCrash: made.id });
  await until(() => s.errors().length, 6000);
  s.lift();
  const back = await start(w, made.secret);
  await until(() => back.stops().length, 4000);
  await expect.poll(async () => (await state(f)).stopUnconfirmed).toBe(false);
  expect(back.pulses()).toEqual([]);
  s.close();
}, 20_000);

it('an order that waits while the object of the hub restarts says that the hub did not answer', async () => {
  const { f, made, hub } = await onHub(b.w, () => false);
  const answer = send(f, {}, 502);
  await until(() => hub.pulses().length);
  await b.w.faults({ hubCrash: made.id });
  expect(await answer).toEqual({ error: 'send_failed', detail: 'The hub did not answer' });
});

it('USB takes over at once from a hub that comes with another token in a hold', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const pixel = await phone(w, f, (await cable(f)).secret);
  const s = await w.live(f);
  s.hold(20, 'vibrate', 200, { way: 'wifi' });
  await until(() => hub.pulses().length === 2);
  const { secret } = await make(w, f, made.id);
  const at = Date.now();
  await ask(w, '/1/device/self', { DeviceToken: secret });
  await until(() => pixel.pulses().length);
  expect(Date.now() - at).toBeLessThan(500);
  s.lift();
  s.close();
});

it('a hub that comes with another token in a hold stops first, and one that could not be told so finds out by itself', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => hub.pulses().length === 2);
  const again = await make(w, f, made.id);
  const next = await start(w, again.secret);
  await until(() => hub.closed() === 1008);
  expect(hub.orders.at(-1).mode).toBe('stop');
  expect(await state(f)).toMatchObject({ mode: null, stopUnconfirmed: false });
  s.close();

  await w.faults({ set: { endFail: 1 } });
  await w.json(`${f.space}/connections/${made.id}`, w.owner, 'DELETE', undefined, 204);
  expect(next.closed()).toBeUndefined();
  await until(() => next.closed() === 1008);
  expect((await w.faults({ hub: made.id })).hub).toEqual({ keys: [], alarm: null });
});

it('a look at the hub that fails once is asked again', async () => {
  const { w } = b;
  const f = await w.fixture('openshock');
  const made = await make(w, f);
  await linkTo(w, f, made);
  await send(f, {}, 502);
  await w.faults({ set: { lookFail: 1 } });
  await send(f, {}, 502);
  await w.faults({ set: { lookFail: 0, tellFail: 1 } });
  await start(w, made.secret);
  await expect.poll(async () => (await w.call(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).status).toBe(200);
});

it('a stop that waits for the hub gets there, also when the database fails as it comes back', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => hub.pulses().length >= 2);
  hub.ws.close(1000);
  await until(() => s.errors().length);
  s.lift();
  await expect.poll(async () => (await state(f)).stopUnconfirmed).toBe(true);
  await w.faults({ set: { tellFail: 2 } });
  const back = await start(w, made.secret);
  await until(() => back.stops().length, 6000);
  await expect.poll(async () => (await state(f)).stopUnconfirmed).toBe(false);
  s.close();
}, 20_000);

// Before the object of the hub reads the token, and after it did.
it.each(['hubDelay', 'tokenDelay'])('a token that ends while its socket opens opens none, and leaves the good one alone (%s)', async (slow) => {
  const { w } = b;
  const { f, made } = await onHub(w);
  await w.faults({ set: { [slow]: 700 } });
  const late = ask(w, '/2/ws/hub', { Upgrade: 'websocket', 'Device-Token': made.secret });
  await sleep(250);
  const again = await make(w, f, made.id);
  await w.faults({ set: { [slow]: 0 } });
  const good = await start(w, again.secret);
  expect((await late).status).toBe(401);
  await sleep(200);
  expect(good.closed()).toBeUndefined();
  expect(await send(f)).toMatchObject({ way: 'wifi' });
});

it('the hub is pinged every 40 seconds, and nothing is kept of one that was removed', async () => {
  const { w } = b;
  const { f, made, hub } = await onHub(w);
  await until(() => hub.pings() > 0);
  const { hub: kept } = await w.faults({ hub: made.id });
  expect(kept.keys).toEqual(['firmware']);
  expect(kept.alarm).toBeGreaterThan(35_000);
  expect(kept.alarm).toBeLessThanOrEqual(40_000);
  await w.json(`${f.space}/connections/${made.id}`, w.owner, 'DELETE', undefined, 204);
  await until(() => hub.closed() === 1008);
  await expect.poll(async () => (await w.faults({ hub: made.id })).hub).toEqual({ keys: [], alarm: null });
});

it('a hub that asks while the database fails is told to wait, not that its token is wrong', async () => {
  const { w } = b;
  const { made } = await onHub(w);
  await w.db.prepare('ALTER TABLE connections RENAME TO away').run();
  try {
    for (const [path, header] of [['/1/device/self', 'DeviceToken'], ['/2/device/assignLCG', 'DeviceToken'], ['/2/ws/hub', 'Device-Token']]) expect((await ask(w, path, { [header]: made.secret, Upgrade: 'websocket' })).status, path).toBe(429);
  } finally {
    await w.db.prepare('ALTER TABLE away RENAME TO connections').run();
  }
  // Also when it fails a moment later.
  await w.faults({ set: { tokenFail: 1 } });
  expect((await ask(w, '/2/ws/hub', { 'Device-Token': made.secret, Upgrade: 'websocket' })).status).toBe(429);
});
