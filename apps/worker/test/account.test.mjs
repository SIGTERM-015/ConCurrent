import { beforeAll, expect, it } from 'vitest';
import { grant, setup, token } from './faults.mjs';

const owner = token('owner');
const rules = [{ when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 100 } }];
const vibrate = { mode: 'vibrate', intensity: 10, durationMs: 300 };
const b = setup();
let w, json, db;
beforeAll(() => void ({ w, json, db } = b));

/** Every row of every table that names this text. */
async function traces(text) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf%'").all();
  const found = [];
  for (const { name } of results)
    for (const row of (await db.prepare(`SELECT * FROM "${name}"`).all()).results) if (JSON.stringify(Object.values(row)).includes(text)) found.push(name);
  return found;
}
const push = (name) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }, language: 'es' });

it('deletes everything of an owner, ends what others were doing there, and leaves the rest alone', async () => {
  const f = await w.linked();
  const vera = await w.join(f, 'vera', grant);
  const veras = await json('/spaces', vera, 'POST', { name: 'Hers' }, 201);
  await w.invite(f, { kind: 'guest', grant });
  await json(f.device + '/keys', owner, 'POST', { name: 'Widget', shot: vibrate }, 201);
  await json(f.device + '/webhooks', owner, 'POST', { name: 'Stream', rules }, 201);
  await json('/push', owner, 'PUT', push('owner'), 204);
  await json(f.device + '/commands', owner, 'POST', vibrate);
  // While it lasts the device is busy for everybody else.
  await expect.poll(async () => (await json(f.device + '/state')).mode, { timeout: 3000 }).toBe(null);
  const live = await w.live(f, vera);
  live.hold(15);
  await expect.poll(() => live.last()?.acknowledgedLevel, { timeout: 3000 }).toBe(15);

  await json('/me', owner, 'DELETE', undefined, 204);
  await expect.poll(() => live.closed()).toBe(4403);
  live.freeze();
  expect(w.provider.modes().at(-1)).toBe('stop');
  expect(await traces('owner')).toEqual([]);
  expect(await traces(f.id)).toEqual([]);
  expect(await db.prepare("SELECT COUNT(*) FROM users WHERE id LIKE 'webhook:%'").first('COUNT(*)')).toBe(0);
  expect((await json('/spaces', vera)).map((s) => s.id)).toEqual([veras.id]);
  // Again, as after a lost answer.
  await json('/me', owner, 'DELETE', undefined, 204);
});

it('takes someone out of the spaces of others, and those stay', async () => {
  const f = await w.fixture();
  expect(await json('/spaces')).toContainEqual({ id: f.space.split('/')[2], name: 'Local', ownerId: 'owner' });
  const leo = await w.join(f, 'leo', grant);
  // An id that ends like his is of another person.
  const other = await w.join(f, 'x:leo', grant);
  await json('/push', leo, 'PUT', push('leo'), 204);
  const use = async (who) => {
    await json(f.device + '/commands', who, 'POST', vibrate);
    await expect.poll(async () => (await json(f.device + '/state')).mode, { timeout: 3000 }).toBe(null);
  };
  await use(leo);
  await use(other);
  const key = await json(f.device + '/keys', leo, 'POST', { name: 'Widget', shot: vibrate }, 201);
  await use(key.secret);
  const { code } = await w.invite(f, { kind: 'member', grant });
  await json(`/invitations/${code}/accept`, leo, 'POST');

  await json('/me', leo, 'DELETE', undefined, 204);
  expect((await json(f.space + '/people')).map((m) => m.userId).sort()).toEqual(['owner', 'x:leo']);
  expect((await db.prepare('SELECT actor FROM audit_log WHERE deviceId=?').bind(f.id).all()).results).toEqual([{ actor: 'member:x:leo' }]);
  expect(await db.prepare("SELECT 1 FROM users WHERE id='leo'").first()).toBe(null);
  await json(f.device, key.secret, 'GET', undefined, 401);
  await json(f.device);
});

/** Rows of the use log, as `[at, spaceId, deviceId, actor]`. */
const write = (rows) =>
  db.prepare("INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome) SELECT value->>0,value->>1,value->>2,value->>3,'{}','sent' FROM json_each(?)").bind(JSON.stringify(rows)).run();
const left = async (where, ...values) => db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE ${where}`).bind(...values).first('n');

it('a deletion that stops half way leaves the account there, and ends the same when it is asked for again', async () => {
  const ada = token('ada');
  const { id: spaceId } = await json('/spaces', ada, 'POST', { name: 'Hers' }, 201);
  const { id } = await json(`/spaces/${spaceId}/devices`, ada, 'POST', { name: 'Ring', kind: 'openshock' }, 201);
  // Hers, what she did elsewhere, and what is of others.
  await write(Array.from({ length: 12_000 }, (_, i) => [Date.now(), ...(i % 3 ? [spaceId, id, 'guest:x:'] : ['elsewhere', 'other', i % 2 ? 'member:ada' : 'member:bob'])]));
  const bobs = await left("actor='member:bob'");
  const last = await db.prepare("SELECT MAX(id) AS id FROM audit_log WHERE spaceId=?").bind(spaceId).first('id');
  await db.prepare(`CREATE TRIGGER broken BEFORE DELETE ON audit_log WHEN old.id=${last} BEGIN SELECT RAISE(ABORT, 'injected'); END`).run();
  try {
    await json('/me', ada, 'DELETE', undefined, 500);
  } finally {
    await db.prepare('DROP TRIGGER broken').run();
  }
  // What was erased stays erased, and the rest can still be found.
  const rest = await left('spaceId=?', spaceId);
  expect(rest).toBeGreaterThan(0);
  expect(rest).toBeLessThan(8000);
  expect((await json('/devices', ada)).map((device) => device.id)).toEqual([id]);

  await json('/me', ada, 'DELETE', undefined, 204);
  expect(await traces('ada')).toEqual([]);
  expect(await traces(spaceId)).toEqual([]);
  expect(await left("actor='member:bob'")).toBe(bobs);
}, 30_000);

it('what is written while an account is being erased goes too, also with an id that was free again', async () => {
  const eva = token('eva');
  const { id: spaceId } = await json('/spaces', eva, 'POST', { name: 'Hers' }, 201);
  await write([[Date.now(), 'elsewhere', 'other', 'guest:x:'], ...Array.from({ length: 3 }, () => [Date.now(), spaceId, 'ring', 'guest:x:'])]);
  const last = await db.prepare('SELECT MAX(id) AS id FROM audit_log').first('id');
  await db.prepare(`CREATE TRIGGER late AFTER DELETE ON audit_log WHEN old.id=${last} AND old.outcome='sent' BEGIN
    INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome) VALUES (CAST(strftime('%s','now') AS INTEGER)*1000,'elsewhere','other','member:eva','{}','late'); END`).run();
  try {
    await json('/me', eva, 'DELETE', undefined, 204);
  } finally {
    await db.prepare('DROP TRIGGER late').run();
  }
  expect(await traces('eva')).toEqual([]);
  expect(await traces(spaceId)).toEqual([]);
});

it('nothing is written of somebody whose account is gone, also when that ends what they were sending', async () => {
  const f = await w.linked();
  const kim = await w.join(f, 'kim', { ...grant, shock: true, warn: 0 });
  const sent = w.call(f.device + '/commands', kim, 'POST', { mode: 'shock', intensity: 20, durationMs: 5000 });
  // The vibration before the shock. When the shock never comes, that is what gets a row.
  await expect.poll(() => w.provider.modes(), { timeout: 3000 }).toEqual(['vibrate']);
  await json('/me', kim, 'DELETE', undefined, 204);
  await sent;
  await b.quiet(f);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(w.provider.modes()).not.toContain('shock');
  expect(await traces('kim')).toEqual([]);
});

it('a device and a space take their use with them, and no other', async () => {
  const f = await w.fixture();
  const spaceId = f.space.split('/')[2];
  const others = await b.another(f);
  await write([...Array.from({ length: 2500 }, () => [Date.now(), spaceId, f.id, 'guest:x:']), [Date.now(), spaceId, others.id, 'guest:x:'], [Date.now(), 'elsewhere', 'other', 'guest:x:']]);
  await json(f.device, owner, 'DELETE', undefined, 204);
  expect([await left('deviceId=?', f.id), await left('deviceId=?', others.id)]).toEqual([0, 1]);
  await write(Array.from({ length: 1500 }, () => [Date.now(), spaceId, others.id, 'guest:x:']));
  await json(f.space, owner, 'DELETE', undefined, 204);
  expect([await left('spaceId=?', spaceId), (await left("spaceId='elsewhere'")) > 0]).toEqual([0, true]);
});

it('waits for a device to confirm its stop, unless told to go on', async () => {
  const f = await w.linked();
  await json(f.device + '/commands', owner, 'POST', { ...vibrate, durationMs: 60_000 });
  w.provider.refuse = ({ mode }) => (mode === 'stop' ? 500 : undefined);
  expect(await json('/me', owner, 'DELETE', undefined, 409)).toEqual({ error: 'stop_unconfirmed' });
  await json(f.device);
  await json('/me?force=true', owner, 'DELETE', undefined, 204);
  w.provider.reset();
  await json(f.device, owner, 'GET', undefined, 404);
});

it('is only for a person with an account', async () => {
  const f = await w.fixture();
  const { code } = await w.invite(f, { kind: 'guest', grant });
  await json('/me', 'cg_' + code, 'DELETE', undefined, 403);
  const key = await json(f.device + '/keys', owner, 'POST', { name: 'Widget', shot: vibrate }, 201);
  await json('/me', key.secret, 'DELETE', undefined, 403);
  await json(f.device);
});

it('forgets the use of a month ago every day', async () => {
  const day = 86_400_000;
  await db.prepare('DELETE FROM audit_log').run();
  for (const days of [1, 29, 31]) await db.prepare("INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome) VALUES (?,'s','d','a','{}',?)").bind(Date.now() - days * day, String(days)).run();
  const minute = Math.floor(Date.now() / 60_000);
  for (const window of [minute, minute - 5]) await db.prepare("INSERT INTO rate_limits(key,window,count) VALUES ('ip:192.0.2.1',?,1)").bind(window).run();
  await (await w.mf.getWorker()).scheduled({ cron: '17 4 * * *' });
  expect((await db.prepare('SELECT outcome FROM audit_log ORDER BY id').all()).results.map((r) => r.outcome)).toEqual(['1', '29']);
  expect((await db.prepare('SELECT window FROM rate_limits').all()).results).toEqual([{ window: minute }]);

  await write(Array.from({ length: 2500 }, (_, i) => [Date.now() - (i % 5 ? 31 : 29) * day, 's', 'd', 'a']));
  await (await w.mf.getWorker()).scheduled({ cron: '17 4 * * *' });
  expect(await left('at<?', Date.now() - 30 * day)).toBe(0);
  expect(await left('1')).toBe(2 + 500);
});
