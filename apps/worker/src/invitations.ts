import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  CODE_ALPHABET,
  grantOn,
  InvitationChangeSchema,
  invitationCode,
  InvitationSchema,
  isOver,
  PauseSchema,
  type Grant,
  type Invitation,
  type InvitationPreview,
  type InvitationView,
} from '@concurrent/core';
import { personOf, refreshAll, spaceFor, type AppEnv, type Env } from './access';
import { byCode, byId, codeOf, idOf, NAMED, sealCode, type Names } from './codes';
import { body } from './http';
import { accept, ownerNameOf, ownOf, pausedAs } from './permissions';

export const invitations = new Hono<AppEnv>();

/** `open` are the devices of the invitation that still exist. */
type StoredInvitation = { id: string; sealed: string | null; spaceId: string; payload: string; accepted: number; acceptedBy: string | null; open: string };
const STORED = `SELECT id,sealed,spaceId,payload,accepted,acceptedBy,(SELECT json_group_array(d.id) FROM devices d WHERE d.spaceId=i.spaceId
  AND d.id IN (SELECT value FROM json_each(i.payload,'$.devices'))) AS open FROM invitations i WHERE revoked=0`;
function readInvitation({ payload, open, ...rest }: StoredInvitation) {
  const invitation = InvitationSchema.parse(JSON.parse(payload));
  const there = new Set(JSON.parse(open) as string[]);
  return { ...rest, payload, invitation, open: invitation.devices.filter((device) => there.has(device)) };
}
/** Whether it still gives something, each device until its own end. */
const usable = ({ invitation, open }: ReturnType<typeof readInvitation>) => open.some((id) => !isOver(grantOn(invitation, id)));
async function invitationView(env: Env, stored: Pick<StoredInvitation, 'id' | 'sealed'>, { kind, name, grant, own = {} }: Invitation, devices: string[]): Promise<InvitationView> {
  return { id: stored.id, code: await codeOf(env, stored), kind, name: name ?? null, grant, devices, own: Object.fromEntries(devices.flatMap((device) => (Object.hasOwn(own, device) ? [[device, own[device]!]] : []))) };
}
/** 60 random bits. */
function newCode() {
  const letters = [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => CODE_ALPHABET[byte % 32]).join('');
  return invitationCode(letters)!;
}
invitations.post('/spaces/:spaceId/invitations', async (c) => {
  const { id: spaceId } = await spaceFor(c, true);
  const data = await body(c, InvitationSchema);
  const invitation = { ...data, devices: [...new Set(data.devices)] };
  if ([invitation.grant, ...Object.values(invitation.own ?? {})].some(isOver)) throw new HTTPException(400, { message: 'expired' });
  const code = newCode();
  const id = await idOf(c.env, code);
  const sealed = await sealCode(c.env, id, code);
  const result = await c.env.DB.prepare(
    `INSERT INTO invitations(id,sealed,spaceId,payload) SELECT ?,?,?,? WHERE
    (SELECT COUNT(*) FROM devices WHERE spaceId=? AND id IN (SELECT value FROM json_each(?)))=?`,
  )
    .bind(id, sealed, spaceId, JSON.stringify(invitation), spaceId, JSON.stringify(invitation.devices), invitation.devices.length)
    .run();
  if (!result.meta.changes) throw new HTTPException(400, { message: 'invalid_devices' });
  return c.json(await invitationView(c.env, { id, sealed }, invitation, invitation.devices), 201);
});
/** The ones that can still be used, newest first. */
invitations.get('/spaces/:spaceId/invitations', async (c) => {
  const { id: spaceId } = await spaceFor(c, true);
  const rows = await c.env.DB.prepare(`${STORED} AND spaceId=? AND accepted=0 ORDER BY rowid DESC`).bind(spaceId).all<StoredInvitation>();
  return c.json(await Promise.all(rows.results.map(readInvitation).filter(usable).map((one) => invitationView(c.env, one, one.invitation, one.open))));
});
const invitationPath = '/spaces/:spaceId/invitations/:invitationId';
invitations.put(invitationPath, async (c) => {
  const { grant, own = {} } = await body(c, InvitationChangeSchema);
  const space = await spaceFor(c, true);
  const db = c.env.DB;
  const names = await byId(c.env, c.req.param('invitationId'));
  const stored = await storedInvitation(db, names);
  if (!stored || stored.spaceId !== space.id || stored.accepted) throw new HTTPException(404, { message: 'invitation_not_found' });
  if (!Object.keys(own).every((device) => stored.invitation.devices.includes(device))) throw new HTTPException(400, { message: 'invalid_devices' });
  // One that had ended before stays as it is, so that the rest of the link can still be changed.
  const over = (next: Grant, before: Grant) => isOver(next) && next.expiresAt !== before.expiresAt;
  if (over(grant, stored.invitation.grant) || Object.entries(own).some(([device, one]) => over(one, grantOn(stored.invitation, device)))) throw new HTTPException(400, { message: 'expired' });
  const payload = await db
    .prepare(`UPDATE invitations SET payload=json_set(payload,'$.grant',json(?3),'$.own',json(?4)) WHERE ${NAMED} AND revoked=0 AND accepted=0 RETURNING payload`)
    .bind(...names, JSON.stringify(grant), JSON.stringify(own))
    .first<string>('payload');
  if (!payload) throw new HTTPException(404, { message: 'invitation_not_found' });
  await refreshAll(c.env, stored.open);
  return c.json(await invitationView(c.env, stored, InvitationSchema.parse(JSON.parse(payload)), stored.open));
});
invitations.patch(invitationPath, async (c) => {
  const space = await spaceFor(c, true);
  const { paused } = await body(c, PauseSchema);
  const db = c.env.DB;
  const names = await byId(c.env, c.req.param('invitationId'));
  const stored = await storedInvitation(db, names);
  if (!stored || stored.spaceId !== space.id) throw new HTTPException(404, { message: 'invitation_not_found' });
  const held = (policy: string) => pausedAs(policy, '?3');
  // Every permission of the link, each as it is now.
  const payload = await db
    .prepare(
      `UPDATE invitations SET payload=json_set(payload,'$.grant',json(${held("json_extract(payload,'$.grant')")}),'$.own',json(COALESCE(${ownOf(held)},'{}')))
      WHERE ${NAMED} AND revoked=0 AND accepted=0 RETURNING payload`,
    )
    .bind(...names, Number(paused))
    .first<string>('payload');
  if (!payload) throw new HTTPException(404, { message: 'invitation_not_found' });
  await refreshAll(c.env, stored.open);
  return c.json(await invitationView(c.env, stored, InvitationSchema.parse(JSON.parse(payload)), stored.open));
});
invitations.delete(invitationPath, async (c) => {
  const space = await spaceFor(c, true);
  const names = await byId(c.env, c.req.param('invitationId'));
  const payload = await c.env.DB.prepare(`UPDATE invitations SET revoked=1 WHERE ${NAMED} AND spaceId=?3 AND accepted=0 RETURNING payload`).bind(...names, space.id).first<string>('payload');
  if (!payload) {
    // Somebody took it, and has it for good: what takes them out is not this.
    const taken = await c.env.DB.prepare(`SELECT 1 FROM invitations WHERE ${NAMED} AND spaceId=?3 AND accepted=1`).bind(...names, space.id).first();
    throw taken ? new HTTPException(409, { message: 'invitation_used' }) : new HTTPException(404, { message: 'not_found' });
  }
  await refreshAll(c.env, InvitationSchema.parse(JSON.parse(payload)).devices);
  return c.body(null, 204);
});

/** An invitation that was not revoked, has not ended and still opens some device, or null. */
async function storedInvitation(db: D1Database, names: Names | null) {
  const row = names && (await db.prepare(`${STORED} AND ${NAMED}`).bind(...names).first<StoredInvitation>());
  const stored = row && readInvitation(row);
  return stored && usable(stored) ? stored : null;
}
/** Whoever has the link may read this, signed in or not. The code cannot be guessed. */
export async function previewInvitation(c: Context<AppEnv>) {
  const preview = await previewOf(c.env, c.req.param('code')!);
  if (!preview) throw new HTTPException(404, { message: 'invitation_not_found' });
  c.header('Cache-Control', 'no-store');
  return c.json(preview);
}
export async function previewOf(env: Env, code: string): Promise<InvitationPreview | null> {
  const db = env.DB;
  const stored = await storedInvitation(db, await byCode(env, code));
  if (!stored || stored.invitation.kind === 'key') return null;
  const { spaceId, accepted, open } = stored;
  const { kind, grant, own = {} } = stored.invitation;
  const [devices, ownerName] = await Promise.all([
    db
      .prepare('SELECT id,name FROM devices WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .bind(JSON.stringify(open))
      .all<{ id: string; name: string }>(),
    ownerNameOf(db, spaceId),
  ]);
  return {
    kind,
    ownerName,
    devices: devices.results.map(({ name }) => name),
    grant,
    own: devices.results.flatMap(({ id, name }) => (Object.hasOwn(own, id) ? [{ device: name, grant: own[id]! }] : [])),
    used: accepted === 1,
  };
}
invitations.post('/invitations/:code/accept', async (c) => {
  const { id: userId } = personOf(c);
  const db = c.env.DB;
  const names = await byCode(c.env, c.req.param('code'));
  // Each turn after the first is because somebody changed or took the invitation meanwhile.
  while (true) {
    const stored = await storedInvitation(db, names);
    if (stored?.invitation.kind !== 'member') throw new HTTPException(404, { message: 'invitation_not_found' });
    const { spaceId, open: deviceIds } = stored;
    const owner = await db.prepare('SELECT ownerId FROM spaces WHERE id=?').bind(spaceId).first<string>('ownerId');
    if (owner === userId) throw new HTTPException(409, { message: 'own_invitation' });
    if (stored.accepted) {
      // The person who took it can open their link again, unless the owner removed them since.
      const member =
        stored.acceptedBy === userId &&
        (await db.prepare('SELECT 1 FROM members WHERE spaceId=? AND userId=?').bind(spaceId, userId).first());
      if (!member) throw new HTTPException(410, { message: 'invitation_used' });
      return c.json({ deviceIds });
    }
    if (await accept(db, userId, stored)) return c.json({ deviceIds });
  }
});
