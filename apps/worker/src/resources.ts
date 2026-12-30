import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  DeviceLinkSchema,
  GrantChangeSchema,
  grantOn,
  GrantSchema,
  MeChangeSchema,
  OWNER_GRANT,
  PauseSchema,
  PushSubscriptionSchema,
  radioFrom,
  radioId,
  RadioSchema,
  ToldAnswerSchema,
  WornChangeSchema,
  type Device,
  type DeviceView,
  type Grant,
  type HistoryView,
  type Member,
  type RadioView,
  type Space,
  type UseView,
  UseViewSchema,
} from '@concurrent/core';
import { z } from 'zod';
import { driverOf, linkDevice, radioFor, setRadio, shockerOf, waysOf, type Ways } from './connections';
import { endHubs, hubsIn } from './hubs';
import { forgetDevices, forgetPerson, HISTORY_MS, type Client } from './history';
import { body, changed } from './http';
import { allowedToChange } from './keys';
import { answerOf, counting, follow, hold, holdPerson, ownerNameOf, peopleOf, readGrant, setGeneral, setOwn, untold, type Told } from './permissions';
import { phonesOf, pushKey, tell, wake } from './push';
import { access, canView, deviceFor, held, isPaused, guestInvitation, personOf, refreshAll, sessionOf, spaceFor, stopFirst, visibleSpaces, type AppEnv, type Env, type Held } from './access';
import { DeviceInput, DeviceUpdate, MemberInput, MemberUpdate, SpaceInput } from './contracts';

export const resources = new Hono<AppEnv>();
resources.get('/spaces', async (c) => c.json(await visibleSpaces(c)));
async function meView(c: Context<AppEnv>) {
  const actor = c.get('actor');
  const [spaces, warn] = await Promise.all([
    visibleSpaces(c),
    actor.kind === 'member' ? c.env.DB.prepare('SELECT warn FROM users WHERE id=?').bind(actor.id).first<number>('warn') : null,
  ]);
  return { actor: { ...actor, hash: undefined }, spaces, warn };
}
resources.get('/me', async (c) => c.json(await meView(c)));
resources.patch('/me', async (c) => {
  const { id: userId } = personOf(c);
  const { warn } = await body(c, MeChangeSchema);
  const db = c.env.DB;
  const [, , followers] = await db.batch<DeviceRow>([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    db.prepare('UPDATE users SET warn=? WHERE id=?').bind(warn, userId),
    db.prepare(`UPDATE devices SET warn=${generalWarn('devices.spaceId')} WHERE ownWarn=0 AND spaceId IN (SELECT id FROM spaces WHERE ownerId=?) RETURNING *`).bind(userId),
  ]);
  await announce(c, followers!.results.map((device) => ({ device, worn: undefined, before: device.worn })));
  return c.json(await meView(c));
});
/**
 * Deletes everything about this person: their spaces with what is in them, and their place in the spaces of others. The
 * account itself is Clerk's, and the page deletes it next.
 */
resources.delete('/me', async (c) => {
  const { id: userId } = personOf(c);
  const db = c.env.DB;
  const devicesOf = async (where: string) =>
    (await db.prepare(`SELECT id FROM devices WHERE spaceId IN (${where})`).bind(userId).all<{ id: string }>()).results.map(({ id }) => id);
  const mine = 'SELECT id FROM spaces WHERE ownerId=?1';
  const [own, all] = await Promise.all([devicesOf(mine), devicesOf('SELECT spaceId FROM members WHERE userId=?1')]);
  await stopFirst(c, own);
  const phones = (await Promise.all(own.map((id) => phonesOf(c.env, id)))).flat();
  const theirHubs = await hubsIn(db, mine, userId);
  // First, so that nobody seems to be gone whose history is still there.
  const written = await forgetPerson(db, userId);
  await db.batch([
    written,
    ...[
      'DELETE FROM spaces WHERE ownerId=?1',
      'DELETE FROM invitations WHERE acceptedBy=?1',
      'DELETE FROM members WHERE userId=?1',
      'DELETE FROM users WHERE id=?1',
      "DELETE FROM rate_limits WHERE key IN ('oauth:' || ?1, 'server:' || ?1)",
    ].map((sql) => db.prepare(sql).bind(userId)),
  ]);
  c.executionCtx.waitUntil(wake(c.env, phones));
  await endHubs(c.env, theirHubs);
  await refreshAll(c.env, all);
  return c.body(null, 204);
});
resources.get('/push-key', async (c) => (personOf(c), c.json({ publicKey: await pushKey(c.env) })));
/** A person takes notifications in up to this many places. The oldest go first. */
const MAX_PUSHES = 10;
resources.put('/push', async (c) => {
  const { id: userId } = personOf(c);
  const { endpoint, keys, language } = await body(c, PushSubscriptionSchema);
  const db = c.env.DB;
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    // A browser is of whoever signed in last.
    db.prepare('INSERT OR REPLACE INTO pushes(endpoint,userId,p256dh,auth,language) VALUES (?,?,?,?,?)').bind(endpoint, userId, keys.p256dh, keys.auth, language),
    db.prepare('DELETE FROM pushes WHERE userId=?1 AND rowid NOT IN (SELECT rowid FROM pushes WHERE userId=?1 ORDER BY rowid DESC LIMIT ?2)').bind(userId, MAX_PUSHES),
  ]);
  return c.body(null, 204);
});
resources.delete('/push', async (c) => {
  const { id: userId } = personOf(c);
  const { endpoint } = await body(c, PushSubscriptionSchema.pick({ endpoint: true }));
  await c.env.DB.prepare('DELETE FROM pushes WHERE endpoint=? AND userId=?').bind(endpoint, userId).run();
  return c.body(null, 204);
});
resources.post('/spaces', async (c) => {
  const { id: ownerId } = personOf(c);
  const { name } = await body(c, SpaceInput);
  const id = crypto.randomUUID();
  const db = c.env.DB;
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(ownerId),
    db.prepare('INSERT INTO spaces(id,name,ownerId) VALUES (?,?,?)').bind(id, name, ownerId),
    db.prepare('INSERT INTO members(spaceId,userId) VALUES (?,?)').bind(id, ownerId),
  ]);
  return c.json({ id, name, ownerId }, 201);
});
resources.patch('/spaces/:spaceId', async (c) => {
  const space = await spaceFor(c, true);
  const { name } = await body(c, SpaceInput);
  changed(await c.env.DB.prepare('UPDATE spaces SET name=? WHERE id=?').bind(name, space.id).run());
  return c.json({ ...space, name });
});
const devicesIn = async (db: D1Database, spaceId: string) => (await db.prepare('SELECT id FROM devices WHERE spaceId=?').bind(spaceId).all<{ id: string }>()).results.map(({ id }) => id);
resources.delete('/spaces/:spaceId', async (c) => {
  const space = await spaceFor(c, true);
  const ids = await devicesIn(c.env.DB, space.id);
  await stopFirst(c, ids);
  const theirHubs = await hubsIn(c.env.DB, '?1', space.id);
  await c.env.DB.batch([await forgetDevices(c.env.DB, ids), c.env.DB.prepare('DELETE FROM spaces WHERE id=?').bind(space.id)]);
  await endHubs(c.env, theirHubs);
  await refreshAll(c.env, ids);
  return c.body(null, 204);
});

/** `warn` is what holds on the device. With `ownWarn` at 0 it is a copy of the one of its owner, and every write keeps it so. */
type DeviceRow = Device & Held & { ownWarn: number };
/** What the owner of the space `spaceId` wants on the devices that have none of their own. */
const generalWarn = (spaceId: string) => `(SELECT u.warn FROM spaces s JOIN users u ON u.id=s.ownerId WHERE s.id=${spaceId})`;
async function visibleDevices(c: Context<AppEnv>, space: Space) {
  const actor = c.get('actor');
  const db = c.env.DB;
  if (actor.kind === 'guest') {
    const invitation = await guestInvitation(db, actor);
    if (!invitation) return [];
    const rows = await db
      .prepare('SELECT * FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .bind(space.id, JSON.stringify(invitation.devices))
      .all<DeviceRow>();
    return rows.results.map((device) => ({ device, grant: held(grantOn(invitation, device.id), device), owner: false, ...untold })).filter(canView);
  }
  if (actor.kind === 'integration') {
    const rows = await db
      .prepare('SELECT d.* FROM devices d JOIN oauth_grants g ON g.deviceId=d.id WHERE d.spaceId=? AND g.authorizationId=? ORDER BY d.id')
      .bind(space.id, actor.id)
      .all<DeviceRow>();
    const seen = await Promise.all(rows.results.map(async (device) => ({ device, permission: await access(db, actor, device.id) })));
    return seen.flatMap(({ device, permission }) => (canView(permission) ? [{ device, grant: permission.grant, owner: false, ...untold }] : []));
  }
  if (space.ownerId === actor.id) {
    const rows = await db
      .prepare('SELECT * FROM devices WHERE spaceId=? ORDER BY id')
      .bind(space.id)
      .all<DeviceRow>();
    return rows.results.map((device) => ({ device, grant: OWNER_GRANT, owner: true, ...untold }));
  }
  const rows = await db
    .prepare(
      `SELECT d.*, ${counting('g')} AS policy, g.told, g.takes FROM devices d JOIN grants g ON d.id=g.deviceId
    WHERE d.spaceId=? AND g.userId=? ORDER BY d.id`,
    )
    .bind(space.id, actor.id)
    .all<DeviceRow & { policy: string } & Told>();
  return rows.results.flatMap(({ policy, told, takes, ...device }) => {
    const permission = { spaceId: space.id, owner: false, grant: held(readGrant(policy), device) };
    return canView(permission) ? [{ device, grant: permission.grant, owner: false, ...answerOf({ told, takes }) }] : [];
  });
}
resources.get('/spaces/:spaceId/devices', async (c) =>
  c.json((await visibleDevices(c, await spaceFor(c))).map(({ device: { id, name, spaceId, kind } }) => ({ id, name, spaceId, kind }))),
);
/** What reached a device, newest first, as far back as it is kept, whenever the clean-up runs. What was written before `who` existed has the level it began at, not the highest. */
const USES = "SELECT id,at,who,name,app,command FROM audit_log WHERE deviceId=? AND id<? AND at>=? AND who IS NOT NULL AND outcome IN ('sent', 'simulated') ORDER BY id DESC LIMIT ?";
type UseRow = Pick<UseView, 'id' | 'who' | 'name' | 'app'> & { at: number; command: string };
async function usesOf(db: D1Database, deviceId: string, before: number, limit: number) {
  const rows = await db.prepare(USES).bind(deviceId, before, Date.now() - HISTORY_MS, limit).all<UseRow>();
  return rows.results.map(({ at, command, ...use }) => UseViewSchema.parse({ ...use, at: new Date(at).toISOString(), durationMs: null, ...JSON.parse(command) }));
}
type Visible = { device: DeviceRow; grant: Grant; owner: boolean } & ReturnType<typeof answerOf>;
/**
 * The ways to the hub of a device and whether each is online, USB first. One that cannot be read must not hide the device.
 * OpenShock counts every question, so only the session asks it, and only with `ask`.
 */
async function waysView(env: Env, client: Client, { cables, account }: Ways, ask: boolean): Promise<DeviceView['ways']> {
  const { device } = client;
  const session = sessionOf(env, device);
  const offline = () => false;
  const online = async (account: NonNullable<Ways['account']>) => {
    const driver = await driverOf(env, device, account);
    return driver.quota ? session.reachable(client, account.link, ask).catch(() => null) : (await driver.status()).online;
  };
  const [usb, wifi] = await Promise.all([cables.length ? session.plugged(cables).catch(offline) : undefined, account ? online(account).catch(offline) : undefined]);
  return [...(usb === undefined ? [] : [{ way: 'usb' as const, online: usb }]), ...(wifi === undefined ? [] : [{ way: 'wifi' as const, online: wifi, ...(account!.hub && { hub: true }) }])];
}
/** One of several is told with what is known already of its hub. */
async function deviceView(c: Context<AppEnv>, { device, grant, owner, told, takes }: Visible, several = false): Promise<DeviceView> {
  const [ownerName, known, [lastUse = null]] = await Promise.all([ownerNameOf(c.env.DB, device.spaceId), waysOf(c.env.DB, device.id), owner ? usesOf(c.env.DB, device.id, Number.MAX_SAFE_INTEGER, 1) : []]);
  const { id, name, spaceId, kind } = device;
  const paused = isPaused(device);
  const [ways, linkedShocker] = await Promise.all([
    waysView(c.env, { device: id, actor: c.get('actor'), socket: null }, known, !several),
    // Unreadable credentials must not hide the device: its owner has to be able to link it again.
    owner && known.account ? shockerOf(c.env, id, known.account).catch(() => null) : null,
  ]);
  const shocker = owner ? (linkedShocker ?? known.shocker) : null;
  const online = ways.some((way) => way.online) || (ways.length && ways.every((way) => way.online === false) ? false : null);
  return { id, name, spaceId, kind, grant, owner, ownerName, linked: ways.length > 0, cable: ways.some(({ way }) => way === 'usb'), ways, online, shocker, told, takes, lastUse, worn: device.worn === 1, warn: device.warn, ownWarn: owner && device.ownWarn === 1, paused, pausedUntil: paused && device.pausedUntil !== null ? new Date(device.pausedUntil).toISOString() : null };
}
async function oneDevice(c: Context<AppEnv>, who: 'owner' | 'viewer'): Promise<Visible> {
  const permission = await deviceFor(c, who);
  const device = await c.env.DB.prepare('SELECT * FROM devices WHERE id=?').bind(c.req.param('deviceId')).first<DeviceRow>();
  if (!device) throw new HTTPException(404, { message: 'device_not_found' });
  const actor = c.get('actor');
  const told =
    actor.kind === 'member' && !permission.owner
      ? await c.env.DB.prepare('SELECT told,takes FROM grants WHERE deviceId=? AND userId=?').bind(device.id, actor.id).first<Told>()
      : null;
  return { device, grant: permission.grant, owner: permission.owner, ...(told ? answerOf(told) : untold) };
}
resources.get('/devices', async (c) => {
  const spaces = await visibleSpaces(c);
  const visible = (await Promise.all(spaces.map((space) => visibleDevices(c, space)))).flat();
  return c.json(await Promise.all(visible.map((row) => deviceView(c, row, true))));
});
resources.post('/spaces/:spaceId/devices', async (c) => {
  const space = await spaceFor(c, true);
  const { name, kind } = await body(c, DeviceInput);
  const device = (await c.env.DB.prepare(`INSERT INTO devices(id,spaceId,name,kind,warn) VALUES (?1,?2,?3,?4,${generalWarn('?2')}) RETURNING *`)
    .bind(crypto.randomUUID(), space.id, name, kind)
    .first<DeviceRow>())!;
  return c.json(await deviceView(c, { device, grant: OWNER_GRANT, owner: true, ...untold }), 201);
});
resources.get('/devices/:deviceId', async (c) => c.json(await deviceView(c, await oneDevice(c, 'viewer'))));
const HISTORY_PAGE = 50;
resources.get('/devices/:deviceId/history', async (c) => {
  await deviceFor(c, 'owner');
  const before = z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER).safeParse(c.req.query('before'));
  if (!before.success) throw new HTTPException(400, { message: 'invalid_before' });
  // One more than fits says whether there is another page.
  const found = await usesOf(c.env.DB, c.req.param('deviceId'), before.data, HISTORY_PAGE + 1);
  const uses = found.slice(0, HISTORY_PAGE);
  return c.json({ uses, next: found.length > HISTORY_PAGE ? uses.at(-1)!.id : null } satisfies HistoryView);
});
resources.get('/devices/:deviceId/radio', async (c) => {
  await deviceFor(c, 'owner');
  const id = c.req.param('deviceId');
  const { account, radio } = await waysOf(c.env.DB, id);
  return c.json({ radio: account ? await radioFor(c.env, id, account).catch(() => null) : radio } satisfies RadioView);
});
/** Pairing: the shocker gets another number or is of another kind. Everybody who may have its hub is told at once. */
resources.put('/devices/:deviceId/radio', async (c) => {
  await deviceFor(c, 'owner');
  const id = c.req.param('deviceId');
  const radio = await body(c, RadioSchema);
  const ways = await waysOf(c.env.DB, id);
  // Then it is the account that says it.
  if (ways.account && !ways.account.hub) throw new HTTPException(409, { message: 'account_linked' });
  if (ways.kind !== 'openshock' || !(ways.cables.length || ways.account)) throw new HTTPException(409, { message: 'no_cable' });
  // A kind that a hub only takes over its cable.
  if (ways.account && !radioFrom(radioId(radio))) throw new HTTPException(400, { message: 'invalid_body' });
  await stopFirst(c, [id]);
  if (!(await setRadio(c.env, id, ways, radio))) throw new HTTPException(409, { message: 'no_cable' });
  await refreshAll(c.env, [id]);
  return c.json({ radio } satisfies RadioView);
});
resources.patch('/devices/:deviceId', async (c) => {
  const row = await oneDevice(c, 'owner');
  const { id } = row.device;
  const change = await body(c, DeviceUpdate);
  const actor = c.get('actor');
  const key = actor.kind === 'device_key' ? actor : null;
  if (key && !allowedToChange(key, change)) throw new HTTPException(403, { message: 'forbidden' });
  const { name = null, kind = null, worn, paused, pausedUntil, warn, ownWarn } = change;
  // Its hub has the other firmware now. The account and the keys for a cable are of the one before.
  const flashed = kind !== null && kind !== row.device.kind;
  if (flashed) {
    if ((await waysOf(c.env.DB, id)).account) throw new HTTPException(409, { message: 'account_linked' });
    await stopFirst(c, [id]);
  }
  const flag = (value: boolean | undefined) => (value === undefined ? null : Number(value));
  // One statement, so two changes at once both count. Taking it off also ends a pause that had an end.
  const linked = 'EXISTS (SELECT 1 FROM device_connections WHERE deviceId=?1)';
  const cables = c.env.DB.prepare(`DELETE FROM device_keys WHERE deviceId=?1 AND cable IS NOT NULL AND NOT ${linked} AND EXISTS (SELECT 1 FROM devices WHERE id=?1 AND kind<>?2)`).bind(id, kind);
  const update = c.env.DB.prepare(
    `UPDATE devices SET name=COALESCE(?1,name), kind=COALESCE(?8,kind), worn=COALESCE(?2,worn),
      paused=CASE WHEN ?3 IS NOT NULL THEN ?3 WHEN ?2=0 AND pausedUntil IS NOT NULL THEN 0 ELSE paused END,
      pausedUntil=CASE WHEN ?3 IS NOT NULL THEN ?4 WHEN ?2=0 THEN NULL ELSE pausedUntil END,
      warn=CASE WHEN ?9 THEN ${generalWarn('devices.spaceId')} WHEN ?6 THEN ?7 ELSE warn END,
      ownWarn=CASE WHEN ?9 THEN 0 WHEN ?6 THEN 1 ELSE ownWarn END
    WHERE id=?5 AND (?8 IS NULL OR ?8=kind OR NOT EXISTS (SELECT 1 FROM device_connections WHERE deviceId=?5)) RETURNING *`,
  ).bind(name, flag(worn), pausedUntil ? 1 : flag(paused), pausedUntil ? Date.parse(pausedUntil) : null, id, Number(warn !== undefined), warn ?? null, kind, Number(ownWarn === false));
  const results = await c.env.DB.batch<DeviceRow>([...(kind === null ? [] : [cables]), update]);
  const [device] = results.at(-1)!.results;
  if (!device) throw flashed ? new HTTPException(409, { message: 'account_linked' }) : new HTTPException(404, { message: 'device_not_found' });
  await announce(c, [{ device, worn, before: row.device.worn }], key?.id);
  return c.json(await deviceView(c, { ...row, device }));
});
/** Tells everybody who has to know that the owner changed these devices. What has to end on one does not wait for the others. */
async function announce(c: Context<AppEnv>, changes: { device: DeviceRow; worn: boolean | undefined; before: number }[], except?: string) {
  const done = await Promise.allSettled(
    changes.map(async ({ device, worn }) => {
      const session = sessionOf(c.env, device.id);
      await session.refresh(device.id);
      await session.pausedUntil(device.id, isPaused(device) ? device.pausedUntil : null);
      if (worn !== undefined) await session.worn(device.id, worn);
    }),
  );
  // One phone may show several of them, and reads them all when it wakes.
  c.executionCtx.waitUntil(Promise.all(changes.map(({ device }) => phonesOf(c.env, device.id, except))).then((phones) => wake(c.env, [...new Set(phones.flat())])));
  const putOn = changes.flatMap(({ device, worn, before }) => (worn && before === 0 && !isPaused(device) ? [device] : []));
  const [first] = putOn;
  if (first) c.executionCtx.waitUntil(ownerNameOf(c.env.DB, first.spaceId).then((name) => tell(c.env, first.spaceId, putOn, name)).catch((error) => console.error('tell', error)));
  for (const result of done) if (result.status === 'rejected') throw result.reason;
}
resources.patch('/spaces/:spaceId/worn', async (c) => {
  const space = await spaceFor(c, true);
  const { on, off } = await body(c, WornChangeSchema);
  const ids = [...new Set([...on, ...off])];
  const these = 'spaceId=?1 AND id IN (SELECT value FROM json_each(?2))';
  // All or nothing, and the same as for one.
  const [before, after] = (await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id,worn FROM devices WHERE ${these}`).bind(space.id, JSON.stringify(ids)),
    c.env.DB
      .prepare(
        `UPDATE devices SET worn=id IN (SELECT value FROM json_each(?3)),
          paused=CASE WHEN id NOT IN (SELECT value FROM json_each(?3)) AND pausedUntil IS NOT NULL THEN 0 ELSE paused END,
          pausedUntil=CASE WHEN id NOT IN (SELECT value FROM json_each(?3)) THEN NULL ELSE pausedUntil END
        WHERE ${these} AND (SELECT COUNT(*) FROM devices WHERE ${these})=?4 RETURNING *`,
      )
      .bind(space.id, JSON.stringify(ids), JSON.stringify(on), ids.length),
  ])) as [D1Result<Pick<DeviceRow, 'id' | 'worn'>>, D1Result<DeviceRow>];
  if (!after.results.length) throw new HTTPException(404, { message: 'device_not_found' });
  const was = new Map(before.results.map(({ id, worn }) => [id, worn]));
  const devices = ids.flatMap((id) => after.results.filter((device) => device.id === id));
  await announce(c, devices.map((device) => ({ device, worn: device.worn === 1, before: was.get(device.id)! })));
  return c.json(await Promise.all(devices.map((device) => deviceView(c, { device, grant: OWNER_GRANT, owner: true, ...untold }, true))));
});
resources.delete('/devices/:deviceId', async (c) => {
  const { device } = await oneDevice(c, 'owner');
  await stopFirst(c, [device.id]);
  const phones = await phonesOf(c.env, device.id);
  await c.env.DB.batch([await forgetDevices(c.env.DB, [device.id]), c.env.DB.prepare('DELETE FROM devices WHERE id=?').bind(device.id)]);
  c.executionCtx.waitUntil(wake(c.env, phones));
  await refreshAll(c.env, [device.id]);
  return c.body(null, 204);
});
resources.put('/devices/:deviceId/link', async (c) => {
  const row = await oneDevice(c, 'owner');
  const link = await body(c, DeviceLinkSchema);
  await stopFirst(c, [row.device.id], 'account');
  await linkDevice(c.env, row.device, link);
  await refreshAll(c.env, [row.device.id]);
  return c.json(await deviceView(c, row));
});
resources.delete('/devices/:deviceId/link', async (c) => {
  const row = await oneDevice(c, 'owner');
  await stopFirst(c, [row.device.id], 'account');
  await c.env.DB.prepare('DELETE FROM device_connections WHERE deviceId=?').bind(row.device.id).run();
  await refreshAll(c.env, [row.device.id]);
  return c.json(await deviceView(c, row));
});

resources.get('/spaces/:spaceId/members', async (c) => {
  const space = await spaceFor(c, true);
  return c.json((await c.env.DB.prepare('SELECT spaceId,userId,name FROM members WHERE spaceId=? ORDER BY userId').bind(space.id).all<Member>()).results);
});
resources.get('/spaces/:spaceId/people', async (c) => c.json(await peopleOf(c.env.DB, (await spaceFor(c, true)).id)));
resources.post('/spaces/:spaceId/members', async (c) => {
  const space = await spaceFor(c, true);
  const { userId, name = null } = await body(c, MemberInput);
  const db = c.env.DB;
  const [, insert] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    db
      .prepare('INSERT OR IGNORE INTO members(spaceId,userId,name) VALUES (?,?,?)')
      .bind(space.id, userId, name),
  ]);
  if (!insert!.meta.changes) throw new HTTPException(409, { message: 'already_a_member' });
  return c.json({ spaceId: space.id, userId, name }, 201);
});
const memberPath = '/spaces/:spaceId/members/:userId';
resources.patch(memberPath, async (c) => {
  const space = await spaceFor(c, true);
  const userId = c.req.param('userId');
  const { name } = await body(c, MemberUpdate);
  changed(
    await c.env.DB.prepare('UPDATE members SET name=? WHERE spaceId=? AND userId=?')
      .bind(name, space.id, userId)
      .run(),
  );
  return c.json({ spaceId: space.id, userId, name });
});
resources.delete(memberPath, async (c) => {
  const space = await spaceFor(c, true);
  const userId = c.req.param('userId');
  if (space.ownerId === userId) throw new HTTPException(409, { message: 'owner_membership' });
  // A webhook is deleted as one, and takes its member with it.
  if (userId.startsWith('webhook:')) throw new HTTPException(404, { message: 'member_not_found' });
  changed(await c.env.DB.prepare('DELETE FROM members WHERE spaceId=? AND userId=?').bind(space.id, userId).run());
  await refreshAll(c.env, await devicesIn(c.env.DB, space.id));
  return c.body(null, 204);
});
/** Whether this person is told when the owner puts the device on. They see it at once, to answer. Choosing them again asks again whoever said no. */
const toldPath = '/devices/:deviceId/told/:userId';
async function setTold(c: Context<AppEnv>, told: 0 | 1) {
  await deviceFor(c, 'owner');
  const { deviceId, userId } = c.req.param() as { deviceId: string; userId: string };
  if (userId.startsWith('webhook:')) throw new HTTPException(404, { message: 'not_found' });
  changed(await c.env.DB.prepare('UPDATE grants SET told=?1, takes=NULLIF(takes,0) WHERE deviceId=?2 AND userId=?3').bind(told, deviceId, userId).run());
  await refreshAll(c.env, [deviceId]);
  return c.body(null, 204);
}
resources.put(toldPath, (c) => setTold(c, 1));
resources.delete(toldPath, (c) => setTold(c, 0));
/** What the person chosen says. They can change it for as long as the owner wants to tell them. */
resources.put('/devices/:deviceId/told', async (c) => {
  const { id: userId } = personOf(c);
  const { device } = await oneDevice(c, 'viewer');
  const { takes } = await body(c, ToldAnswerSchema);
  changed(await c.env.DB.prepare('UPDATE grants SET takes=? WHERE deviceId=? AND userId=? AND told=1').bind(Number(takes), device.id, userId).run());
  await refreshAll(c.env, [device.id]);
  return c.body(null, 204);
});
resources.put(memberPath + '/grant', async (c) => {
  const space = await spaceFor(c, true);
  const grant = await body(c, GrantSchema);
  const userId = c.req.param('userId')!;
  if (space.ownerId === userId) throw new HTTPException(409, { message: 'owner_membership' });
  // The grant of a webhook is for one device, and follows nothing.
  const devices = userId.startsWith('webhook:') ? null : await setGeneral(c.env.DB, space.id, userId, grant);
  if (!devices) throw new HTTPException(404, { message: 'member_not_found' });
  await refreshAll(c.env, devices);
  return c.json(grant);
});
/** Somebody on every device of whoever asks, in all of their spaces. */
resources.patch('/people/:userId', async (c) => {
  const { id: ownerId } = personOf(c);
  const { paused } = await body(c, PauseSchema);
  const userId = c.req.param('userId');
  if (userId === ownerId) throw new HTTPException(409, { message: 'owner_membership' });
  // A webhook is for one device, and is held back there.
  const devices = userId.startsWith('webhook:') ? null : await holdPerson(c.env.DB, ownerId, userId, paused);
  if (!devices) throw new HTTPException(404, { message: 'member_not_found' });
  await refreshAll(c.env, devices);
  return c.body(null, 204);
});
const grantPath = '/devices/:deviceId/grants/:userId';
resources.put(grantPath, async (c) => {
  const { spaceId } = await deviceFor(c, 'owner');
  const grant = await body(c, GrantSchema);
  const { deviceId, userId } = c.req.param();
  if (!(await c.env.DB.batch(setOwn(c.env.DB, { spaceId, deviceId, userId }, grant))).at(-1)!.meta.changes) throw new HTTPException(404, { message: 'not_found' });
  await refreshAll(c.env, [deviceId]);
  return c.json(grant);
});
resources.patch(grantPath, async (c) => {
  const { spaceId } = await deviceFor(c, 'owner');
  const { own, paused } = await body(c, GrantChangeSchema);
  const where = { spaceId, deviceId: c.req.param('deviceId'), userId: c.req.param('userId') };
  const grant = own === false ? await follow(c.env.DB, where, paused) : paused === undefined ? null : await hold(c.env.DB, where, paused);
  if (!grant) throw new HTTPException(404, { message: 'grant_not_found' });
  await refreshAll(c.env, [where.deviceId]);
  return c.json(grant);
});
resources.delete(grantPath, async (c) => {
  await deviceFor(c, 'owner');
  changed(
    await c.env.DB.prepare('DELETE FROM grants WHERE deviceId=? AND userId=?')
      .bind(c.req.param('deviceId'), c.req.param('userId'))
      .run(),
  );
  await refreshAll(c.env, [c.req.param('deviceId')]);
  return c.body(null, 204);
});
