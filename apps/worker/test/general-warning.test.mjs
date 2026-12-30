import { expect, it } from 'vitest';
import { grant, setup, token, until } from './faults.mjs';
import { migrate } from './migrate.mjs';
import { fire } from './worker.mjs';

// The vibration before a shock that a person wants on all of their devices, and the one of a device alone.
const b = setup();
const all = { ...grant, shock: true };
const shock = { mode: 'shock', intensity: 20, durationMs: 300 };
const WARNING = ['vibrate', 50, 500];
const SHOCK = ['shock', 20, 300];
const sent = () => b.outputs().map((c) => [c.mode, c.intensity, c.ms]);
const general = (warn) => b.w.json('/me', b.w.owner, 'PATCH', { warn });
/** What the owner reads of a device: what holds there, and whether it is its own. */
const said = async (f) => {
  const { warn, ownWarn } = await b.w.json(f.device);
  return [warn, ownWarn];
};
const { quiet } = b;
async function send(f, jwt) {
  const before = sent().length;
  await b.w.json(f.device + '/commands', jwt, 'POST', shock);
  await quiet(f);
  return sent().slice(before);
}

it('reaches a person, a link, a key, a widget and a webhook on every device, and never the owner', async () => {
  const { json, call, owner } = b.w;
  const f = await b.w.linked();
  const vera = await b.w.join(f, 'vera', all);
  const made = async (kind) => (await b.w.invite(f, { kind, grant: all })).code;
  const [link, key] = ['cg_' + (await made('guest')), 'cc_sk_' + (await made('key'))];
  const widget = (await json(f.device + '/keys', vera, 'POST', { name: 'Widget', shot: shock }, 201)).secret;
  const hook = await json(f.device + '/webhooks', owner, 'POST', { name: 'Tips', rules: [{ when: [], command: shock }], grant: { ...all, webhooks: true } }, 201);
  expect(await general(0)).toMatchObject({ actor: { id: 'owner' }, warn: 0 });
  expect((await json('/me', owner)).warn).toBe(0);
  expect(await said(f)).toEqual([0, false]);
  for (const who of [vera, link, key]) {
    expect(await json(f.device, who)).toMatchObject({ warn: 0, ownWarn: false, grant: { warn: 0 } });
    expect(await send(f, who)).toEqual([WARNING, SHOCK]);
  }
  expect(await send(f, widget)).toEqual([WARNING, SHOCK]);
  const before = sent().length;
  expect((await fire(b.w, hook, {})).status).toBe(200);
  await quiet(f);
  expect(sent().slice(before)).toEqual([WARNING, SHOCK]);
  expect(await send(f, owner)).toEqual([SHOCK]);

  // It is of the owner, and nobody else reads or changes it.
  expect((await json('/me', vera)).warn).toBe(null);
  expect((await json('/me', link)).warn).toBe(null);
  expect((await call('/me', link, 'PATCH', { warn: null })).status).toBe(403);
  await json('/me', vera, 'PATCH', { warn: null });
  expect(await said(f)).toEqual([0, false]);
  for (const wrong of [{ warn: -1 }, { warn: 86_401 }, {}]) expect((await call('/me', owner, 'PATCH', wrong)).status).toBe(400);
  await general(null);
});

it('a device has its own instead, also none, until it follows again, and a new one follows', async () => {
  const { json, call, owner } = b.w;
  const f = await b.w.linked();
  const vera = await b.w.join(f, 'vera', all);
  expect(await said(f)).toEqual([null, false]);
  await general(600);
  const later = await b.w.fixture();
  expect(await said(later)).toEqual([600, false]);

  expect(await json(f.device, owner, 'PATCH', { warn: null })).toMatchObject({ warn: null, ownWarn: true });
  expect((await json(f.device, vera)).grant).not.toHaveProperty('warn');
  expect(await send(f, vera)).toEqual([SHOCK]);
  await general(0);
  expect([await said(f), await said(later)]).toEqual([[null, true], [0, false]]);
  // Less often than the general one: the device is what counts.
  await json(f.device, owner, 'PATCH', { warn: 900 });
  expect((await json(f.device, vera)).grant.warn).toBe(900);
  // One of a person still makes it more often.
  await json(f.device + '/grants/vera', owner, 'PUT', { ...all, warn: 60 });
  expect((await json(f.device, vera)).grant.warn).toBe(60);
  await json(f.device + '/grants/vera', owner, 'PUT', all);

  // Something else about the device leaves it alone.
  expect(await json(f.device, owner, 'PATCH', { name: 'Collar' })).toMatchObject({ warn: 900, ownWarn: true });
  expect(await json(f.device, owner, 'PATCH', { ownWarn: false })).toMatchObject({ warn: 0, ownWarn: false });
  expect(await send(f, vera)).toEqual([WARNING, SHOCK]);
  for (const wrong of [{ ownWarn: true }, { warn: 60, ownWarn: false }]) expect((await call(f.device, owner, 'PATCH', wrong)).status).toBe(400);
  expect((await call(f.device, vera, 'PATCH', { ownWarn: false })).status).toBe(404);
  await general(null);
  expect([await said(f), await said(later)]).toEqual([[null, false], [null, false]]);
});

it('tells whoever is on a device that follows, at once, and the next shock has it', async () => {
  const f = await b.w.linked();
  const vera = await b.w.join(f, 'vera', all);
  const live = await b.w.live(f, vera);
  await until(() => live.last());
  const told = () => live.frames.filter((frame) => frame.type === 'access').length;
  const before = told();
  await general(0);
  await until(() => told() > before);
  live.hold(20, 'shock');
  await until(() => sent().length >= 2);
  live.lift();
  expect(sent().slice(0, 2).map(([mode]) => mode)).toEqual(['vibrate', 'shock']);
  live.close();
  await quiet(f);
  await general(null);
});

it('goes away with the account', async () => {
  const leo = token('leo');
  const { id } = await b.w.json('/spaces', leo, 'POST', { name: 'His' }, 201);
  await b.w.json('/me', leo, 'PATCH', { warn: 600 });
  await b.w.json('/me', leo, 'DELETE', undefined, 204);
  expect(await b.w.db.prepare("SELECT 1 FROM users WHERE id='leo'").first()).toBe(null);
  expect(await b.w.json('/me', leo)).toMatchObject({ spaces: [], warn: null });
  const next = await b.w.json('/spaces', leo, 'POST', { name: 'Again' }, 201);
  expect(next.id).not.toBe(id);
  expect(await b.w.json(`/spaces/${next.id}/devices`, leo, 'POST', { name: 'Collar', kind: 'pishock' }, 201)).toMatchObject({ warn: null, ownWarn: false });
});

it('the devices from before keep what they had as their own, and the rest follow', async () => {
  const { db } = b.w;
  const [often, always, none] = [await b.w.fixture(), await b.w.fixture(), await b.w.fixture()];
  // As the database was before it.
  await db.batch(['ALTER TABLE users DROP COLUMN warn', 'ALTER TABLE devices DROP COLUMN ownWarn'].map((one) => db.prepare(one)));
  for (const [f, warn] of [[often, 600], [always, 0], [none, null]]) await db.prepare('UPDATE devices SET warn=? WHERE id=?').bind(warn, f.id).run();
  await migrate(db, '0019_general_warning.sql');
  expect((await b.w.json('/me')).warn).toBe(null);
  expect([await said(often), await said(always), await said(none)]).toEqual([[600, true], [0, true], [null, false]]);
});
