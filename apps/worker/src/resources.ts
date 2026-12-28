import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  ConnectionInputSchema,
  DeviceLinkSchema,
  GrantSchema,
  CODE_ALPHABET,
  invitationCode,
  InvitationSchema,
  PushSubscriptionSchema,
  ToldAnswerSchema,
  type ConnectionView,
  type Device,
  type DeviceMemberView,
  type DeviceView,
  type Grant,
  type HistoryView,
  type Invitation,
  type InvitationPreview,
  type InvitationView,
  type Member,
  type Space,
  type UseView,
  UseViewSchema,
} from '@concurrent/core';
import { z } from 'zod';
import { driverOf, linkDevice, shockerOf, shockersOf, wayOf } from './connections';
import { body } from './http';
import { seal } from './credentials';
import { allowedToChange } from './keys';
import { phonesOf, pushKey, tell, wake } from './push';
import { access, canView, held, isPaused, ownerGrant, guestInvitation, refreshAll, sessionOf, type AppEnv, type Held } from './access';
import {
  DeviceInvitationInput,
  DeviceInput,
  DeviceUpdate,
  MemberInput,
  MemberUpdate,
  SpaceInput,
} from './contracts';

function memberId(c: Context<AppEnv>): string {
  const actor = c.get('actor');
  if (actor.kind !== 'member') throw new HTTPException(403, { message: 'member_required' });
  return actor.id;
}
async function spaceFor(c: Context<AppEnv>, owner = false): Promise<Space> {
  const actor = c.get('actor');
  const db = c.env.DB;
  const row = await db.prepare('SELECT * FROM spaces WHERE id=?').bind(c.req.param('spaceId')).first<Space>();
  if (
    row &&
    actor.kind === 'member' &&
    (row.ownerId === actor.id ||
      (!owner &&
        (await db
          .prepare('SELECT 1 FROM members WHERE spaceId=? AND userId=?')
          .bind(row.id, actor.id)
          .first())))
  )
    return row;
  if (row && !owner && actor.kind === 'integration' && (await visibleSpaces(c)).some(({ id }) => id === row.id)) return row;
  if (row && !owner && actor.kind === 'guest' && row.id === actor.space && (await guestInvitation(db, actor)))
    return row;
  throw new HTTPException(404, { message: 'space_not_found' });
}
async function findDevice(c: Context<AppEnv>, owner = false) {
  const id = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, c.get('actor'), id);
  if (!permission || (owner ? !permission.owner : !canView(permission)))
    throw new HTTPException(404, { message: 'device_not_found' });
  return permission;
}
function changed(result: D1Result) {
  if (!result.meta.changes) throw new HTTPException(404, { message: 'not_found' });
}

export const resources = new Hono<AppEnv>();
async function visibleSpaces(c: Context<AppEnv>) {
  const actor = c.get('actor');
  const query =
    actor.kind === 'guest'
      ? c.env.DB.prepare('SELECT * FROM spaces WHERE id=?').bind(actor.space)
      : actor.kind === 'integration'
        ? c.env.DB.prepare('SELECT * FROM spaces WHERE id IN (SELECT spaceId FROM oauth_grants WHERE authorizationId=?) ORDER BY id').bind(actor.id)
        : c.env.DB.prepare('SELECT s.* FROM spaces s JOIN members m ON m.spaceId=s.id WHERE m.userId=? ORDER BY s.id').bind(actor.id);
  return (await query.all<Space>()).results;
}
resources.get('/spaces', async (c) => c.json(await visibleSpaces(c)));
resources.get('/me', async (c) => c.json({ actor: c.get('actor'), spaces: await visibleSpaces(c) }));
/**
 * Deletes everything about this person: their spaces with what is in them, and their place in the spaces of others. The
 * account itself is Clerk's, and the page deletes it next.
 */
resources.delete('/me', async (c) => {
  const userId = memberId(c);
  const db = c.env.DB;
  const devicesOf = async (where: string) =>
    (await db.prepare(`SELECT id FROM devices WHERE spaceId IN (${where})`).bind(userId).all<{ id: string }>()).results.map(({ id }) => id);
  const mine = 'SELECT id FROM spaces WHERE ownerId=?1';
  const [own, all] = await Promise.all([devicesOf(mine), devicesOf('SELECT spaceId FROM members WHERE userId=?1')]);
  await stopFirst(c, own);
  const phones = (await Promise.all(own.map((id) => phonesOf(c.env, id)))).flat();
  await db.batch(
    [
      `DELETE FROM audit_log WHERE spaceId IN (${mine}) OR actor='member:' || ?1 OR ((actor LIKE 'device_key:%' OR actor LIKE 'integration:%') AND substr(actor, -length(?1) - 1)=':' || ?1)`,
      'DELETE FROM spaces WHERE ownerId=?1',
      'DELETE FROM invitations WHERE acceptedBy=?1',
      'DELETE FROM members WHERE userId=?1',
      'DELETE FROM users WHERE id=?1',
      "DELETE FROM rate_limits WHERE key='oauth:' || ?1",
    ].map((sql) => db.prepare(sql).bind(userId)),
  );
  c.executionCtx.waitUntil(wake(c.env, phones));
  await refreshAll(c.env, all);
  return c.body(null, 204);
});
resources.get('/push-key', async (c) => (memberId(c), c.json({ publicKey: await pushKey(c.env) })));
/** A person takes notifications in up to this many places. The oldest go first. */
const MAX_PUSHES = 10;
resources.put('/push', async (c) => {
  const userId = memberId(c);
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
  const userId = memberId(c);
  const { endpoint } = await body(c, PushSubscriptionSchema.pick({ endpoint: true }));
  await c.env.DB.prepare('DELETE FROM pushes WHERE endpoint=? AND userId=?').bind(endpoint, userId).run();
  return c.body(null, 204);
});
resources.post('/spaces', async (c) => {
  const ownerId = memberId(c);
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
resources.get('/spaces/:spaceId', async (c) => c.json(await spaceFor(c)));
resources.patch('/spaces/:spaceId', async (c) => {
  const space = await spaceFor(c, true);
  const { name } = await body(c, SpaceInput);
  changed(await c.env.DB.prepare('UPDATE spaces SET name=? WHERE id=?').bind(name, space.id).run());
  return c.json({ ...space, name });
});
resources.delete('/spaces/:spaceId', async (c) => {
  const space = await spaceFor(c, true);
  const devices = await c.env.DB.prepare('SELECT id FROM devices WHERE spaceId=?').bind(space.id).all<{ id: string }>();
  const ids = devices.results.map((d) => d.id);
  await stopFirst(c, ids);
  await c.env.DB.prepare('DELETE FROM spaces WHERE id=?').bind(space.id).run();
  await Promise.all(ids.map((id) => sessionOf(c.env, id).refresh(id)));
  return c.body(null, 204);
});

type DeviceRow = Device & Held;
/** Whether the owner chose to tell someone when they put the device on, and what that person says to it. */
type Told = { told: number | null; takes: number | null };
const answerOf = ({ told, takes }: Told) => ({ told: told === 1, takes: takes === null ? null : takes === 1 });
const untold = answerOf({ told: null, takes: null });
async function visibleDevices(c: Context<AppEnv>, space: Space) {
  const actor = c.get('actor');
  const db = c.env.DB;
  if (actor.kind === 'guest') {
    const invitation = await guestInvitation(db, actor);
    if (!invitation?.grant.view) return [];
    const rows = await db
      .prepare('SELECT * FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .bind(space.id, JSON.stringify(invitation.devices))
      .all<DeviceRow>();
    return rows.results.map((device) => ({ device, grant: held(invitation.grant, device), owner: false, ...untold }));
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
    return rows.results.map((device) => ({ device, grant: ownerGrant, owner: true, ...untold }));
  }
  const rows = await db
    .prepare(
      `SELECT d.*, g.policy, g.told, g.takes FROM devices d JOIN grants g ON d.id=g.deviceId
    WHERE d.spaceId=? AND g.userId=? ORDER BY d.id`,
    )
    .bind(space.id, actor.id)
    .all<DeviceRow & { policy: string } & Told>();
  return rows.results.flatMap(({ policy, told, takes, ...device }) => {
    const permission = { spaceId: space.id, owner: false, grant: held(GrantSchema.parse(JSON.parse(policy)), device) };
    return canView(permission) ? [{ device, grant: permission.grant, owner: false, ...answerOf({ told, takes }) }] : [];
  });
}
resources.get('/spaces/:spaceId/devices', async (c) =>
  c.json((await visibleDevices(c, await spaceFor(c))).map(({ device: { id, name, spaceId, kind } }) => ({ id, name, spaceId, kind }))),
);
/** Stops devices with the driver they have now, before it goes away. */
async function stopFirst(c: Context<AppEnv>, devices: string[]) {
  const stopped = await Promise.all(devices.map((id) => sessionOf(c.env, id).release(id)));
  if (stopped.includes(false) && c.req.query('force') !== 'true')
    throw new HTTPException(409, { message: 'stop_unconfirmed' });
}
const ownerNameOf = (db: D1Database, spaceId: string) =>
  db
    .prepare('SELECT m.name FROM spaces s JOIN members m ON m.spaceId=s.id AND m.userId=s.ownerId WHERE s.id=?')
    .bind(spaceId)
    .first<string>('name');
/** What reached a device, newest first. What was written before `who` existed has the level it began at, not the highest. */
const USES = "SELECT id,at,who,name,app,command FROM audit_log WHERE deviceId=? AND id<? AND who IS NOT NULL AND outcome IN ('sent', 'simulated') ORDER BY id DESC LIMIT ?";
type UseRow = Pick<UseView, 'id' | 'who' | 'name' | 'app'> & { at: number; command: string };
async function usesOf(db: D1Database, deviceId: string, before: number, limit: number) {
  const rows = await db.prepare(USES).bind(deviceId, before, limit).all<UseRow>();
  return rows.results.map(({ at, command, ...use }) => UseViewSchema.parse({ ...use, at: new Date(at).toISOString(), durationMs: null, ...JSON.parse(command) }));
}
type Visible = { device: DeviceRow; grant: Grant; owner: boolean } & ReturnType<typeof answerOf>;
async function deviceView(c: Context<AppEnv>, { device, grant, owner, told, takes }: Visible): Promise<DeviceView> {
  const [ownerName, way, [lastUse = null]] = await Promise.all([ownerNameOf(c.env.DB, device.spaceId), wayOf(c.env.DB, device.id), owner ? usesOf(c.env.DB, device.id, Number.MAX_SAFE_INTEGER, 1) : []]);
  const { id, name, spaceId, kind } = device;
  const paused = isPaused(device);
  const shocker = owner && way ? await shockerOf(c.env, id, way).catch(() => null) : null;
  const view = { id, name, spaceId, kind, grant, owner, ownerName, cable: way?.cable === 1, shocker, told, takes, lastUse, worn: device.worn === 1, warn: device.warn, paused, pausedUntil: paused && device.pausedUntil !== null ? new Date(device.pausedUntil).toISOString() : null };
  try {
    if (!way) return { ...view, linked: false, online: null };
    if (way.cable) return { ...view, linked: true, online: await sessionOf(c.env, id).plugged(way.link) };
    return { ...view, linked: true, online: (await (await driverOf(c.env, id, way)).status()).online };
  } catch {
    // Unreadable credentials must not hide the device: its owner has to be able to link it again.
    return { ...view, linked: true, online: false };
  }
}
async function oneDevice(c: Context<AppEnv>, owner = false): Promise<Visible> {
  const permission = await findDevice(c, owner);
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
  return c.json(await Promise.all(visible.map((row) => deviceView(c, row))));
});
resources.post('/spaces/:spaceId/devices', async (c) => {
  const space = await spaceFor(c, true);
  const { name, kind } = await body(c, DeviceInput);
  const device = (await c.env.DB.prepare('INSERT INTO devices(id,spaceId,name,kind) VALUES (?,?,?,?) RETURNING *')
    .bind(crypto.randomUUID(), space.id, name, kind)
    .first<DeviceRow>())!;
  return c.json(await deviceView(c, { device, grant: ownerGrant, owner: true, ...untold }), 201);
});
resources.get('/devices/:deviceId', async (c) => c.json(await deviceView(c, await oneDevice(c))));
const HISTORY_PAGE = 50;
resources.get('/devices/:deviceId/history', async (c) => {
  await findDevice(c, true);
  const before = z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER).safeParse(c.req.query('before'));
  if (!before.success) throw new HTTPException(400, { message: 'invalid_before' });
  // One more than fits says whether there is another page.
  const found = await usesOf(c.env.DB, c.req.param('deviceId'), before.data, HISTORY_PAGE + 1);
  const uses = found.slice(0, HISTORY_PAGE);
  return c.json({ uses, next: found.length > HISTORY_PAGE ? uses.at(-1)!.id : null } satisfies HistoryView);
});
resources.patch('/devices/:deviceId', async (c) => {
  const row = await oneDevice(c, true);
  const { id } = row.device;
  const change = await body(c, DeviceUpdate);
  const actor = c.get('actor');
  const key = actor.kind === 'device_key' ? actor : null;
  if (key && !allowedToChange(key, change)) throw new HTTPException(403, { message: 'forbidden' });
  const { name = null, worn, paused, pausedUntil, warn } = change;
  const flag = (value: boolean | undefined) => (value === undefined ? null : Number(value));
  // One statement, so two changes at once both count. Taking it off also ends a pause that had an end.
  const device = await c.env.DB.prepare(
    `UPDATE devices SET name=COALESCE(?1,name), worn=COALESCE(?2,worn),
      paused=CASE WHEN ?3 IS NOT NULL THEN ?3 WHEN ?2=0 AND pausedUntil IS NOT NULL THEN 0 ELSE paused END,
      pausedUntil=CASE WHEN ?3 IS NOT NULL THEN ?4 WHEN ?2=0 THEN NULL ELSE pausedUntil END,
      warn=CASE WHEN ?6 THEN ?7 ELSE warn END
    WHERE id=?5 RETURNING *`,
  )
    .bind(name, flag(worn), pausedUntil ? 1 : flag(paused), pausedUntil ? Date.parse(pausedUntil) : null, id, Number(warn !== undefined), warn ?? null)
    .first<DeviceRow>();
  if (!device) throw new HTTPException(404, { message: 'device_not_found' });
  await sessionOf(c.env, id).refresh(id);
  await sessionOf(c.env, id).pausedUntil(id, isPaused(device) ? device.pausedUntil : null);
  if (worn !== undefined) await sessionOf(c.env, id).worn(id, worn);
  c.executionCtx.waitUntil(phonesOf(c.env, id, key?.id).then((phones) => wake(c.env, phones)));
  if (worn && row.device.worn === 0 && !isPaused(device))
    c.executionCtx.waitUntil(ownerNameOf(c.env.DB, device.spaceId).then((name) => tell(c.env, device, name)).catch((error) => console.error('tell', error)));
  return c.json(await deviceView(c, { ...row, device }));
});
resources.delete('/devices/:deviceId', async (c) => {
  const { device } = await oneDevice(c, true);
  await stopFirst(c, [device.id]);
  const phones = await phonesOf(c.env, device.id);
  await c.env.DB.prepare('DELETE FROM devices WHERE id=?').bind(device.id).run();
  c.executionCtx.waitUntil(wake(c.env, phones));
  await sessionOf(c.env, device.id).refresh(device.id);
  return c.body(null, 204);
});
resources.put('/devices/:deviceId/link', async (c) => {
  const row = await oneDevice(c, true);
  const link = await body(c, DeviceLinkSchema);
  // The phone would go on with the shocker that it has.
  if ((await wayOf(c.env.DB, row.device.id))?.cable) throw new HTTPException(409, { message: 'cable_mode' });
  await stopFirst(c, [row.device.id]);
  await linkDevice(c.env, row.device, link);
  await sessionOf(c.env, row.device.id).refresh(row.device.id);
  return c.json(await deviceView(c, row));
});
resources.delete('/devices/:deviceId/link', async (c) => {
  const row = await oneDevice(c, true);
  await stopFirst(c, [row.device.id]);
  await c.env.DB.prepare('DELETE FROM device_connections WHERE deviceId=?').bind(row.device.id).run();
  await sessionOf(c.env, row.device.id).refresh(row.device.id);
  return c.json(await deviceView(c, row));
});

async function listMembers(c: Context<AppEnv>, spaceId: string) {
  return c.json(
    (await c.env.DB.prepare('SELECT * FROM members WHERE spaceId=? ORDER BY userId').bind(spaceId).all())
      .results,
  );
}
resources.get('/spaces/:spaceId/members', async (c) => listMembers(c, (await spaceFor(c, true)).id));
resources.get('/devices/:deviceId/members', async (c) => {
  const { spaceId } = await findDevice(c, true);
  const rows = await c.env.DB.prepare(
    `SELECT m.userId,m.name,g.policy,g.told,g.takes,s.ownerId,EXISTS(SELECT 1 FROM pushes WHERE userId=m.userId) AS reachable FROM members m JOIN spaces s ON s.id=m.spaceId
    LEFT JOIN grants g ON g.userId=m.userId AND g.deviceId=? WHERE m.spaceId=? ORDER BY m.userId`,
  )
    .bind(c.req.param('deviceId'), spaceId)
    .all<{ userId: string; name: string | null; policy: string | null; ownerId: string; reachable: number } & Told>();
  return c.json(
    rows.results.map(({ userId, name, policy, told, takes, ownerId, reachable }): DeviceMemberView => {
      const kind = userId === ownerId ? 'owner' : userId.startsWith('webhook:') ? 'webhook' : 'member';
      return { userId, name, kind, grant: kind === 'owner' ? ownerGrant : policy ? GrantSchema.parse(JSON.parse(policy)) : null, ...answerOf({ told, takes }), reachable: reachable === 1 };
    }),
  );
});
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
resources.get(memberPath, async (c) => {
  const space = await spaceFor(c, true);
  const row = await c.env.DB.prepare('SELECT * FROM members WHERE spaceId=? AND userId=?')
    .bind(space.id, c.req.param('userId'))
    .first<Member>();
  if (!row) throw new HTTPException(404, { message: 'member_not_found' });
  return c.json(row);
});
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
  if (space.ownerId === c.req.param('userId')) throw new HTTPException(409, { message: 'owner_membership' });
  const userId = c.req.param('userId');
  changed(await c.env.DB.prepare('DELETE FROM members WHERE spaceId=? AND userId=?').bind(space.id, userId).run());
  const devices = await c.env.DB.prepare('SELECT id FROM devices WHERE spaceId=?').bind(space.id).all<{ id: string }>();
  await refreshAll(c.env, devices.results.map((d) => d.id));
  return c.body(null, 204);
});
resources.get('/devices/:deviceId/grants', async (c) => {
  await findDevice(c, true);
  const rows = await c.env.DB.prepare('SELECT userId,policy FROM grants WHERE deviceId=? ORDER BY userId')
    .bind(c.req.param('deviceId'))
    .all<{ userId: string; policy: string }>();
  return c.json(
    rows.results.map((row) => ({ userId: row.userId, grant: GrantSchema.parse(JSON.parse(row.policy)) })),
  );
});
/** Whether this person is told when the owner puts the device on. They see it at once, to answer. Choosing them again asks again whoever said no. */
const toldPath = '/devices/:deviceId/told/:userId';
async function setTold(c: Context<AppEnv>, told: 0 | 1) {
  await findDevice(c, true);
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
  const userId = memberId(c);
  const { device } = await oneDevice(c);
  const { takes } = await body(c, ToldAnswerSchema);
  changed(await c.env.DB.prepare('UPDATE grants SET takes=? WHERE deviceId=? AND userId=? AND told=1').bind(Number(takes), device.id, userId).run());
  await refreshAll(c.env, [device.id]);
  return c.body(null, 204);
});
const grantPath = '/devices/:deviceId/grants/:userId';
resources.get(grantPath, async (c) => {
  await findDevice(c, true);
  const row = await c.env.DB.prepare('SELECT policy FROM grants WHERE deviceId=? AND userId=?')
    .bind(c.req.param('deviceId'), c.req.param('userId'))
    .first<string>('policy');
  if (!row) throw new HTTPException(404, { message: 'grant_not_found' });
  return c.json(GrantSchema.parse(JSON.parse(row)));
});
resources.put(grantPath, async (c) => {
  const { spaceId } = await findDevice(c, true);
  const grant = await body(c, GrantSchema);
  const { deviceId, userId } = c.req.param();
  changed(
    await c.env.DB.prepare(
      `INSERT INTO grants(spaceId,deviceId,userId,policy) SELECT spaceId,?,userId,? FROM members WHERE spaceId=? AND userId=?
    ON CONFLICT(deviceId,userId) DO UPDATE SET policy=excluded.policy`,
    )
      .bind(deviceId, JSON.stringify(grant), spaceId, userId)
      .run(),
  );
  await refreshAll(c.env, [deviceId]);
  return c.json(grant);
});
resources.delete(grantPath, async (c) => {
  await findDevice(c, true);
  changed(
    await c.env.DB.prepare('DELETE FROM grants WHERE deviceId=? AND userId=?')
      .bind(c.req.param('deviceId'), c.req.param('userId'))
      .run(),
  );
  await refreshAll(c.env, [c.req.param('deviceId')]);
  return c.body(null, 204);
});

type StoredInvitation = { spaceId: string; payload: string; accepted: number; acceptedBy: string | null };
const ended = ({ expiresAt }: Grant) => expiresAt !== undefined && Date.parse(expiresAt) <= Date.now();

const invitationView = (id: string, { kind, name, grant, devices }: Invitation): InvitationView => ({ id, kind, name: name ?? null, grant, devices });
/** 60 random bits. */
function newCode() {
  const letters = [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => CODE_ALPHABET[byte % 32]).join('');
  return invitationCode(letters)!;
}
async function invite(c: Context<AppEnv>, spaceId: string, deviceId?: string) {
  const data = deviceId ? await body(c, DeviceInvitationInput) : await body(c, InvitationSchema);
  const invitation = { ...data, devices: [...new Set(data.devices ?? [deviceId!])] };
  const { devices } = invitation;
  if (deviceId && (devices.length !== 1 || devices[0] !== deviceId))
    throw new HTTPException(400, { message: 'invalid_devices' });
  if (ended(invitation.grant)) throw new HTTPException(400, { message: 'expired' });
  const id = newCode();
  const result = await c.env.DB.prepare(
    `INSERT INTO invitations(id,spaceId,payload) SELECT ?,?,? WHERE
    (SELECT COUNT(*) FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)))=?`,
  )
    .bind(id, spaceId, JSON.stringify(invitation), spaceId, JSON.stringify(devices), devices.length)
    .run();
  if (!result.meta.changes) throw new HTTPException(400, { message: 'invalid_devices' });
  return c.json(invitationView(id, invitation), 201);
}
resources.post('/spaces/:spaceId/invitations', async (c) => invite(c, (await spaceFor(c, true)).id));
resources.post('/devices/:deviceId/invitations', async (c) =>
  invite(c, (await findDevice(c, true)).spaceId, c.req.param('deviceId')),
);
resources.get('/devices/:deviceId/invitations', async (c) => {
  const { spaceId } = await findDevice(c, true);
  const rows = await c.env.DB.prepare(
    `SELECT id,payload FROM invitations WHERE spaceId=? AND revoked=0 AND accepted=0
    AND EXISTS (SELECT 1 FROM json_each(payload,'$.devices') WHERE value=?) ORDER BY rowid DESC`,
  )
    .bind(spaceId, c.req.param('deviceId'))
    .all<{ id: string; payload: string }>();
  const open = rows.results
    .map(({ id, payload }) => ({ id, invitation: InvitationSchema.parse(JSON.parse(payload)) }))
    .filter(({ invitation }) => !ended(invitation.grant));
  return c.json(open.map(({ id, invitation }) => invitationView(id, invitation)));
});
const invitationPath = '/spaces/:spaceId/invitations/:invitationId';
resources.put(invitationPath + '/grant', async (c) => {
  const space = await spaceFor(c, true);
  const grant = await body(c, GrantSchema);
  const id = c.req.param('invitationId')!;
  const stored = await storedInvitation(c.env.DB, id);
  if (!stored || stored.spaceId !== space.id || stored.accepted)
    throw new HTTPException(404, { message: 'invitation_not_found' });
  if (ended(grant)) throw new HTTPException(400, { message: 'expired' });
  const invitation = InvitationSchema.parse({ ...stored.invitation, grant });
  changed(
    await c.env.DB.prepare('UPDATE invitations SET payload=? WHERE id=? AND revoked=0 AND accepted=0')
      .bind(JSON.stringify(invitation), id)
      .run(),
  );
  await refreshAll(c.env, invitation.devices);
  return c.json(invitationView(id, invitation));
});
resources.delete(invitationPath, async (c) => {
  const space = await spaceFor(c, true);
  const payload = await c.env.DB.prepare('UPDATE invitations SET revoked=1 WHERE spaceId=? AND id=? RETURNING payload')
    .bind(space.id, c.req.param('invitationId'))
    .first<string>('payload');
  if (!payload) throw new HTTPException(404, { message: 'not_found' });
  await refreshAll(c.env, InvitationSchema.parse(JSON.parse(payload)).devices);
  return c.body(null, 204);
});

/** An invitation that was not revoked, has not ended and still opens some device, or null. */
async function storedInvitation(db: D1Database, id: string) {
  const row = await db
    .prepare(
      `SELECT spaceId,payload,accepted,acceptedBy FROM invitations i WHERE id=? AND revoked=0
      AND EXISTS (SELECT 1 FROM devices WHERE spaceId=i.spaceId AND id IN (SELECT value FROM json_each(i.payload,'$.devices')))`,
    )
    .bind(id)
    .first<StoredInvitation>();
  if (!row) return null;
  const { payload, ...rest } = row;
  const invitation = InvitationSchema.parse(JSON.parse(payload));
  return ended(invitation.grant) ? null : { ...rest, invitation };
}
/** Whoever has the link may read this, signed in or not. The id cannot be guessed. */
export async function previewInvitation(c: Context<AppEnv>) {
  const preview = await previewOf(c.env.DB, c.req.param('invitationId')!);
  if (!preview) throw new HTTPException(404, { message: 'invitation_not_found' });
  c.header('Cache-Control', 'no-store');
  return c.json(preview);
}
export async function previewOf(db: D1Database, id: string): Promise<InvitationPreview | null> {
  const stored = await storedInvitation(db, id);
  if (!stored || stored.invitation.kind === 'key') return null;
  const { spaceId, accepted, invitation } = stored;
  const { kind } = stored.invitation;
  const [devices, ownerName] = await Promise.all([
    db
      .prepare('SELECT name FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .bind(spaceId, JSON.stringify(invitation.devices))
      .all<{ name: string }>(),
    ownerNameOf(db, spaceId),
  ]);
  return {
    kind,
    ownerName,
    devices: devices.results.map((d) => d.name),
    grant: invitation.grant,
    used: accepted === 1,
  };
}
resources.post('/invitations/:invitationId/accept', async (c) => {
  const userId = memberId(c);
  const db = c.env.DB;
  const id = c.req.param('invitationId');
  const stored = await storedInvitation(db, id);
  if (stored?.invitation.kind !== 'member') throw new HTTPException(404, { message: 'invitation_not_found' });
  const { spaceId, invitation } = stored;
  const space = await db.prepare('SELECT ownerId FROM spaces WHERE id=?').bind(spaceId).first<string>('ownerId');
  if (space === userId) throw new HTTPException(409, { message: 'own_invitation' });
  const deviceIds = invitation.devices;
  if (stored.accepted) {
    // The person who took it can open their link again, unless the owner removed them since.
    const member =
      stored.acceptedBy === userId &&
      (await db.prepare('SELECT 1 FROM members WHERE spaceId=? AND userId=?').bind(spaceId, userId).first());
    if (!member) throw new HTTPException(410, { message: 'invitation_used' });
    return c.json({ deviceIds });
  }
  const mine = 'SELECT spaceId FROM invitations WHERE id=? AND acceptedBy=?';
  const [, taken] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    db
      .prepare('UPDATE invitations SET accepted=1,acceptedBy=? WHERE id=? AND revoked=0 AND accepted=0')
      .bind(userId, id),
    db
      .prepare(`INSERT OR IGNORE INTO members(spaceId,userId,name) SELECT spaceId,?,? FROM (${mine})`)
      .bind(userId, invitation.name ?? null, id, userId),
    // A link never changes limits the owner set for this person, but it does renew the ones that ended.
    db
      .prepare(
        `INSERT INTO grants(spaceId,deviceId,userId,policy) SELECT d.spaceId,d.id,?,? FROM devices d
      WHERE d.spaceId IN (${mine}) AND d.id IN (SELECT value FROM json_each(?))
      ON CONFLICT(deviceId,userId) DO UPDATE SET policy=excluded.policy
      WHERE julianday(json_extract(grants.policy,'$.expiresAt')) <= julianday('now')`,
      )
      .bind(userId, JSON.stringify(invitation.grant), id, userId, JSON.stringify(deviceIds)),
  ]);
  if (!taken!.meta.changes) {
    // Lost a race. Against their own second request that is no loss.
    const winner = await db.prepare('SELECT acceptedBy FROM invitations WHERE id=? AND revoked=0').bind(id).first<string>('acceptedBy');
    if (winner !== userId) throw new HTTPException(410, { message: 'invitation_used' });
  }
  return c.json({ deviceIds });
});

const connections = '/spaces/:spaceId/connections';
resources.get(connections, async (c) => {
  const space = await spaceFor(c, true);
  const rows = await c.env.DB.prepare(
    `SELECT c.id,c.kind,c.label,c.createdAt,
    (SELECT json_group_array(deviceId ORDER BY deviceId) FROM device_connections WHERE connectionId=c.id) AS devices
    FROM connections c WHERE spaceId=? ORDER BY c.id`,
  )
    .bind(space.id)
    .all<{ id: string; kind: Device['kind']; label: string; createdAt: string; devices: string }>();
  return c.json(rows.results.map(({ devices, ...info }) => ({ ...info, deviceIds: JSON.parse(devices) })));
});
resources.post(connections, async (c) => {
  const space = await spaceFor(c, true);
  const { label, account } = await body(c, ConnectionInputSchema);
  const { kind } = account;
  const id = crypto.randomUUID();
  const ciphertext = await seal(c.env.CREDENTIALS_KEY, id, JSON.stringify(account));
  const createdAt = new Date().toISOString();
  await c.env.DB.prepare(
    'INSERT INTO connections(id,spaceId,kind,label,createdAt,ciphertext) VALUES (?,?,?,?,?,?)',
  )
    .bind(id, space.id, kind, label, createdAt, ciphertext)
    .run();
  return c.json({ id, kind, label, createdAt, deviceIds: [] } satisfies ConnectionView, 201);
});
resources.get(connections + '/:connectionId/shockers', async (c) => {
  const space = await spaceFor(c, true);
  return c.json(await shockersOf(c.env, space.id, c.req.param('connectionId')!));
});
resources.delete(connections + '/:connectionId', async (c) => {
  const space = await spaceFor(c, true);
  const id = c.req.param('connectionId');
  const linked = await c.env.DB.prepare('SELECT deviceId FROM device_connections WHERE connectionId=? AND spaceId=?')
    .bind(id, space.id)
    .all<{ deviceId: string }>();
  const devices = linked.results.map((row) => row.deviceId);
  await stopFirst(c, devices);
  changed(await c.env.DB.prepare('DELETE FROM connections WHERE spaceId=? AND id=?').bind(space.id, id).run());
  await Promise.all(devices.map((device) => sessionOf(c.env, device).refresh(device)));
  return c.body(null, 204);
});
