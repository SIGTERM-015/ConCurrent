import { afterAll, beforeAll, expect, it } from 'vitest';
import { startWorker, token } from './worker.mjs';

const owner = token('owner');
const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 25, maxDuration: null, cooldown: 0, games: false, webhooks: false };
const rules = [{ when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 100 } }];
const vibrate = { mode: 'vibrate', intensity: 10, durationMs: 300 };
let w, json, db;
beforeAll(async () => {
  w = await startWorker();
  ({ json, db } = w);
});
afterAll(() => w?.dispose());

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
  await json(f.device + '/invitations', owner, 'POST', { kind: 'guest', grant }, 201);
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
  await json(f.space, owner);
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
  const { id } = await json(f.device + '/invitations', owner, 'POST', { kind: 'member', grant }, 201);
  await json(`/invitations/${id}/accept`, leo, 'POST');

  await json('/me', leo, 'DELETE', undefined, 204);
  expect((await json(f.device + '/members')).map((m) => m.userId).sort()).toEqual(['owner', 'x:leo']);
  expect((await db.prepare('SELECT actor FROM audit_log WHERE deviceId=?').bind(f.id).all()).results).toEqual([{ actor: 'member:x:leo' }]);
  expect(await db.prepare("SELECT 1 FROM users WHERE id='leo'").first()).toBe(null);
  await json(f.device, key.secret, 'GET', undefined, 401);
  await json(f.device);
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
  const { id } = await json(f.device + '/invitations', owner, 'POST', { kind: 'guest', grant }, 201);
  await json('/me', 'cg_' + id, 'DELETE', undefined, 403);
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
});
