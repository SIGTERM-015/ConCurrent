import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { GrantSchema, InvitationSchema, type Device, type Member, type Space } from '@concurrent/core';
import type { z } from 'zod';
import { checkEndpoint, connectedDriver, linkDevice } from './connections';
import { seal } from './credentials';
import { signGuest } from './auth';
import { access, canView, ownerGrant, guestInvitation, type AppEnv } from './access';
import {
  ConnectionInput,
  DeviceInvitationInput,
  DeviceInput,
  DeviceUpdate,
  MemberInput,
  MemberUpdate,
  SpaceInput,
} from './contracts';

export async function body<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!result.success) throw new HTTPException(400, { message: 'invalid_body' });
  return result.data;
}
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
      : c.env.DB.prepare(
          'SELECT s.* FROM spaces s JOIN members m ON m.spaceId=s.id WHERE m.userId=? ORDER BY s.id',
        ).bind(actor.id);
  return (await query.all<Space>()).results;
}
resources.get('/spaces', async (c) => c.json(await visibleSpaces(c)));
resources.get('/me', async (c) => c.json({ actor: c.get('actor'), spaces: await visibleSpaces(c) }));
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
  await c.env.DB.prepare('DELETE FROM spaces WHERE id=?').bind(space.id).run();
  return c.body(null, 204);
});

async function visibleDevices(c: Context<AppEnv>, space: Space) {
  const actor = c.get('actor');
  const db = c.env.DB;
  if (actor.kind === 'guest') {
    const invitation = await guestInvitation(db, actor);
    if (!invitation?.grant.view) return [];
    const rows = await db
      .prepare('SELECT * FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .bind(space.id, JSON.stringify(invitation.devices))
      .all<Device>();
    return rows.results.map((device) => ({ device, grant: invitation.grant, owner: false }));
  }
  if (space.ownerId === actor.id) {
    const rows = await db
      .prepare('SELECT * FROM devices WHERE spaceId=? ORDER BY id')
      .bind(space.id)
      .all<Device>();
    return rows.results.map((device) => ({ device, grant: ownerGrant, owner: true }));
  }
  const rows = await db
    .prepare(
      `SELECT d.*, g.policy FROM devices d JOIN grants g ON d.id=g.deviceId
    WHERE d.spaceId=? AND g.userId=? ORDER BY d.id`,
    )
    .bind(space.id, actor.id)
    .all<Device & { policy: string }>();
  return rows.results.flatMap(({ policy, ...device }) => {
    const permission = { spaceId: space.id, owner: false, grant: GrantSchema.parse(JSON.parse(policy)) };
    return canView(permission) ? [{ device, grant: permission.grant, owner: false }] : [];
  });
}
resources.get('/spaces/:spaceId/devices', async (c) =>
  c.json((await visibleDevices(c, await spaceFor(c))).map((row) => row.device)),
);
resources.get('/devices', async (c) => {
  const devices = [];
  for (const space of await visibleSpaces(c)) {
    for (const { device, grant, owner } of await visibleDevices(c, space)) {
      const driver = await connectedDriver(c.env, device.id);
      devices.push({ ...device, grant, owner, online: driver ? (await driver.status()).online : true });
    }
  }
  return c.json(devices);
});
resources.post('/spaces/:spaceId/devices', async (c) => {
  const space = await spaceFor(c, true);
  const input = await body(c, DeviceInput);
  const id = crypto.randomUUID();
  const device = { id, spaceId: space.id, name: input.name, kind: input.kind };
  const writes = [
    c.env.DB.prepare('INSERT INTO devices(id,spaceId,name,kind) VALUES (?,?,?,?)').bind(
      id,
      space.id,
      input.name,
      input.kind,
    ),
  ];
  if ('connectionId' in input) writes.push(await linkDevice(c.env, device, input));
  await c.env.DB.batch(writes);
  return c.json(device, 201);
});
resources.get('/devices/:deviceId', async (c) => {
  await findDevice(c);
  return c.json(
    await c.env.DB.prepare('SELECT * FROM devices WHERE id=?').bind(c.req.param('deviceId')).first(),
  );
});
resources.patch('/devices/:deviceId', async (c) => {
  await findDevice(c, true);
  const input = await body(c, DeviceUpdate);
  const id = c.req.param('deviceId');
  const device = await c.env.DB.prepare('SELECT * FROM devices WHERE id=?').bind(id).first<Device>();
  if (!device) throw new HTTPException(404, { message: 'device_not_found' });
  const writes = [];
  if (input.name !== undefined)
    writes.push(c.env.DB.prepare('UPDATE devices SET name=? WHERE id=?').bind(input.name, id));
  if ('connectionId' in input) writes.push(await linkDevice(c.env, device, input));
  await c.env.DB.batch(writes);
  return c.json({ ...device, name: input.name ?? device.name });
});
resources.delete('/devices/:deviceId', async (c) => {
  await findDevice(c, true);
  await c.env.DB.prepare('DELETE FROM devices WHERE id=?').bind(c.req.param('deviceId')).run();
  return c.body(null, 204);
});

async function listMembers(c: Context<AppEnv>, spaceId: string) {
  return c.json(
    (await c.env.DB.prepare('SELECT * FROM members WHERE spaceId=? ORDER BY userId').bind(spaceId).all())
      .results,
  );
}
resources.get('/spaces/:spaceId/members', async (c) => listMembers(c, (await spaceFor(c, true)).id));
resources.get('/devices/:deviceId/members', async (c) => listMembers(c, (await findDevice(c, true)).spaceId));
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
  changed(
    await c.env.DB.prepare('DELETE FROM members WHERE spaceId=? AND userId=?')
      .bind(space.id, c.req.param('userId'))
      .run(),
  );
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
  return c.json(grant);
});
resources.delete(grantPath, async (c) => {
  await findDevice(c, true);
  changed(
    await c.env.DB.prepare('DELETE FROM grants WHERE deviceId=? AND userId=?')
      .bind(c.req.param('deviceId'), c.req.param('userId'))
      .run(),
  );
  return c.body(null, 204);
});

async function invite(c: Context<AppEnv>, spaceId: string, deviceId?: string) {
  const data = deviceId ? await body(c, DeviceInvitationInput) : await body(c, InvitationSchema);
  const invitation = { ...data, devices: data.devices ?? [deviceId!] };
  if (deviceId && (invitation.devices.length !== 1 || invitation.devices[0] !== deviceId))
    throw new HTTPException(400, { message: 'invalid_devices' });
  const id = crypto.randomUUID();
  const exp = invitation.grant.expiresAt
    ? Math.floor(Date.parse(invitation.grant.expiresAt) / 1000)
    : undefined;
  if (exp !== undefined && exp * 1000 <= Date.now()) throw new HTTPException(400, { message: 'expired' });
  const devices = [...new Set(invitation.devices)];
  const token =
    invitation.kind === 'guest'
      ? await signGuest(
          { iss: 'concurrent:guest', sub: id, space: spaceId, devices, grant: invitation.grant, exp: exp! },
          c.env.GUEST_TOKEN_SECRET,
        )
      : undefined;
  const result = await c.env.DB.prepare(
    `INSERT INTO invitations(id,spaceId,payload) SELECT ?,?,? WHERE
    (SELECT COUNT(*) FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)))=?`,
  )
    .bind(
      id,
      spaceId,
      JSON.stringify({ ...invitation, devices }),
      spaceId,
      JSON.stringify(devices),
      devices.length,
    )
    .run();
  if (!result.meta.changes) throw new HTTPException(400, { message: 'invalid_devices' });
  c.header('Cache-Control', 'no-store');
  return c.json({ id, token }, 201);
}
resources.post('/spaces/:spaceId/invitations', async (c) => invite(c, (await spaceFor(c, true)).id));
resources.post('/devices/:deviceId/invitations', async (c) =>
  invite(c, (await findDevice(c, true)).spaceId, c.req.param('deviceId')),
);
resources.delete('/spaces/:spaceId/invitations/:invitationId', async (c) => {
  const space = await spaceFor(c, true);
  changed(
    await c.env.DB.prepare('UPDATE invitations SET revoked=1 WHERE spaceId=? AND id=?')
      .bind(space.id, c.req.param('invitationId'))
      .run(),
  );
  return c.body(null, 204);
});
resources.post('/invitations/:invitationId/accept', async (c) => {
  const userId = memberId(c);
  const db = c.env.DB;
  const id = c.req.param('invitationId');
  const row = await db
    .prepare('SELECT spaceId,payload,accepted FROM invitations WHERE id=? AND revoked=0')
    .bind(id)
    .first<{ spaceId: string; payload: string; accepted: number }>();
  if (!row) throw new HTTPException(404, { message: 'invitation_not_found' });
  const inv = InvitationSchema.parse(JSON.parse(row.payload));
  if (inv.kind !== 'identified' || inv.userId !== userId)
    throw new HTTPException(404, { message: 'invitation_not_found' });
  if (inv.grant.expiresAt && Date.parse(inv.grant.expiresAt) <= Date.now())
    throw new HTTPException(410, { message: 'expired' });
  if (row.accepted) return c.body(null, 204);
  const open = 'SELECT spaceId FROM invitations WHERE id=? AND revoked=0 AND accepted=0';
  const results = await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    db
      .prepare('INSERT OR IGNORE INTO members(spaceId,userId) SELECT spaceId,? FROM (' + open + ')')
      .bind(userId, id),
    db
      .prepare(
        `INSERT INTO grants(spaceId,deviceId,userId,policy) SELECT d.spaceId,d.id,?,? FROM devices d
      WHERE d.spaceId IN (${open}) AND d.id IN (SELECT value FROM json_each(?))
      ON CONFLICT(deviceId,userId) DO UPDATE SET policy=excluded.policy`,
      )
      .bind(userId, JSON.stringify(inv.grant), id, JSON.stringify(inv.devices)),
    db.prepare('UPDATE invitations SET accepted=1 WHERE id=? AND revoked=0').bind(id),
  ]);
  changed(results[3]!);
  return c.body(null, 204);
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
  const { label, kind, config } = await body(c, ConnectionInput);
  checkEndpoint(config);
  const id = crypto.randomUUID();
  const ciphertext = await seal(c.env.CREDENTIALS_KEY, id, JSON.stringify(config));
  const createdAt = new Date().toISOString();
  await c.env.DB.prepare(
    'INSERT INTO connections(id,spaceId,kind,label,createdAt,ciphertext) VALUES (?,?,?,?,?,?)',
  )
    .bind(id, space.id, kind, label, createdAt, ciphertext)
    .run();
  return c.json({ id, kind, label, createdAt, deviceIds: [] }, 201);
});
resources.delete(connections + '/:connectionId', async (c) => {
  const space = await spaceFor(c, true);
  changed(
    await c.env.DB.prepare('DELETE FROM connections WHERE spaceId=? AND id=?')
      .bind(space.id, c.req.param('connectionId'))
      .run(),
  );
  return c.body(null, 204);
});
