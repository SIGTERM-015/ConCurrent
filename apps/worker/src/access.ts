import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { grantOn, InvitationSchema, isOver, meet, OWNER_GRANT, strictestWarn, type Device, type Grant, type Space, type Standing } from '@concurrent/core';
import type { Actor, AuthEnv } from './auth';
import { byCode, NAMED, namesOf } from './codes';
import { grantOf, readGrant } from './permissions';
import type { AccountBudget } from './account-budget';
import type { HubSession } from './hub-session';
import type { DeviceSession } from './session';

export type Env = AuthEnv & {
  /** Webhook secrets derive from it, and links and keys are found with it. */
  GUEST_TOKEN_SECRET: string;
  CREDENTIALS_KEY: string;
  PISHOCK_BASE_URL?: string;
  OPENSHOCK_BASE_URL?: string;
  ANDROID_CERT_SHA256?: string;
  /** Where people write to whoever runs this server. With it there are a privacy page and terms. */
  CONTACT?: string;
  VERSION: string;
  DB: D1Database;
  SESSIONS: DurableObjectNamespace<DeviceSession>;
  HUBS: DurableObjectNamespace<HubSession>;
  ACCOUNTS: DurableObjectNamespace<AccountBudget>;
  ASSETS?: Fetcher;
};
export type AppEnv = { Bindings: Env; Variables: { actor: Actor } };
export type Access = Standing & { kind: Device['kind']; spaceId: string };
/** What the owner has set on a device, as D1 keeps it. */
export type Held = { worn: number; paused: number; pausedUntil: number | null; warn: number | null };
/** After the code of a link there may be `_` and an id that the browser of the guest made up. */
const GUEST_TOKEN = /^(?:(cc_sk)|cg)_([0-9A-Z]{4}(?:-[0-9A-Z]{4}){2})(?:_([\w-]{1,64}))?$/;
export async function verifyGuest(env: Env, token: string): Promise<Extract<Actor, { kind: 'guest' }> | null> {
  const [, key, code, visitor = ''] = GUEST_TOKEN.exec(token) ?? [];
  const names = code && !(key && visitor) ? await byCode(env, code) : null;
  const row = names && (await env.DB.prepare(`SELECT id,spaceId FROM invitations WHERE ${NAMED}`).bind(...names).first<{ id: string; spaceId: string }>());
  if (!row) return null;
  const { id, spaceId: space } = row;
  // The invitation says when it ends, and the owner can change that.
  const actor = { kind: 'guest', id, ...(id !== names[0] && { hash: names[0] }), visitor, space, expires: Number.MAX_SAFE_INTEGER } as const;
  const invitation = await guestInvitation(env.DB, actor);
  // Neither opens what the other is for.
  return invitation?.kind === (key ? 'key' : 'guest') ? actor : null;
}
export async function guestInvitation(db: D1Database, actor: Extract<Actor, { kind: 'guest' }>) {
  const row = await db
    .prepare(`SELECT payload FROM invitations WHERE ${NAMED} AND spaceId=?3 AND revoked=0`)
    .bind(...namesOf(actor), actor.space)
    .first<string>('payload');
  if (!row) return null;
  const invitation = InvitationSchema.parse(JSON.parse(row));
  // Each device may end at another time.
  return invitation.kind !== 'member' && invitation.devices.some((device) => !isOver(grantOn(invitation, device))) ? invitation : null;
}

export const access = async (db: D1Database, actor: Actor, device: string) => (await readAccess(db, actor, device))();
/** What `access()` says from what the database has now, whenever it is asked: an end, of a pause too, counts from its moment on. */
export async function readAccess(db: D1Database, actor: Actor, device: string): Promise<() => Access | null> {
  const nothing = () => null;
  const over = () => actor.expires <= Date.now();
  if (over()) return nothing;
  const space = await db
    .prepare('SELECT s.*, d.kind, d.worn, d.paused, d.pausedUntil, d.warn FROM spaces s JOIN devices d ON s.id=d.spaceId WHERE d.id=?')
    .bind(device)
    .first<Space & Pick<Device, 'kind'> & Held>();
  if (!space) return nothing;
  const here = { kind: space.kind, spaceId: space.id, worn: space.worn === 1 };
  const lent = (grant: Grant): Access => ({ ...here, owner: false, grant: held(grant, space) });
  if (actor.kind === 'guest') {
    if (actor.space !== space.id) return nothing;
    const invitation = await guestInvitation(db, actor);
    const grant = invitation?.devices.includes(device) ? grantOn(invitation, device) : null;
    return () => (grant && !over() && !isOver(grant) ? lent(grant) : null);
  }
  if (actor.kind === 'device_key') {
    if (actor.deviceId !== device) return nothing;
    const exists = await db
      .prepare('SELECT 1 FROM device_keys WHERE id=? AND deviceId=? AND userId=?')
      .bind(actor.id, device, actor.userId)
      .first();
    if (!exists) return nothing;
    return readAccess(db, { kind: 'member', id: actor.userId, expires: actor.expires }, device);
  }
  if (actor.kind === 'integration') {
    const policy = await db
      .prepare('SELECT g.policy FROM oauth_tokens t JOIN oauth_grants g ON g.authorizationId=t.authorizationId WHERE t.id=? AND g.deviceId=?')
      .bind(actor.session, device)
      .first<string>('policy');
    if (!policy) return nothing;
    const limits = readGrant(policy);
    const personNow = await readAccess(db, { kind: 'member', id: actor.userId, expires: actor.expires }, device);
    return () => {
      const person = personNow();
      // Never the owner, even when the owner authorised it: it has limits, and a pause holds it back.
      return person && lent(meet(person.grant, limits));
    };
  }
  if (space.ownerId === actor.id) return () => (over() ? null : { ...here, owner: true, grant: OWNER_GRANT });
  const grant = await grantOf(db, device, actor.id);
  return () => (grant && !over() ? lent(grant) : null);
}
/** A grant with what the owner has set on the device for everyone else: the pause, and the vibration before a shock. */
export function held(grant: Grant, device: Held): Grant {
  const warn = strictestWarn(grant.warn, device.warn);
  return { ...grant, ...(isPaused(device) && { paused: true }), ...(warn !== undefined && { warn }) };
}
export const isPaused = ({ paused, pausedUntil }: Held) => paused === 1 && (pausedUntil === null || pausedUntil > Date.now());
/** Tells whoever is on these devices that what they may do has changed, and ends what is no longer allowed. */
export const refreshAll = (env: Env, devices: string[]) => Promise.all(devices.map((id) => sessionOf(env, id).refresh(id)));
export const sessionOf = (env: Env, device: string) => env.SESSIONS.get(env.SESSIONS.idFromName(device));

export function canView<T extends Pick<Access, 'grant'>>(a: T | null): a is T {
  return !!a?.grant.view && !isOver(a.grant);
}

/** The person who asks. A link, a key or a program is none. */
export function personOf(c: Context<AppEnv>) {
  const actor = c.get('actor');
  if (actor.kind !== 'member') throw new HTTPException(403, { message: 'member_required' });
  return actor;
}
/** What whoever asks may do on the device of the address, which they have to own, or at least to see. */
export async function deviceFor(c: Context<AppEnv>, who: 'owner' | 'viewer') {
  const deviceId = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, c.get('actor'), deviceId);
  if (!permission || (who === 'owner' ? !permission.owner : !canView(permission))) throw new HTTPException(404, { message: 'device_not_found' });
  return { ...permission, deviceId };
}

/** The spaces that whoever asks can see. */
export async function visibleSpaces(c: Context<AppEnv>) {
  const actor = c.get('actor');
  const query =
    actor.kind === 'guest'
      ? c.env.DB.prepare('SELECT * FROM spaces WHERE id=?').bind(actor.space)
      : actor.kind === 'integration'
        ? c.env.DB.prepare('SELECT * FROM spaces WHERE id IN (SELECT spaceId FROM oauth_grants WHERE authorizationId=?) ORDER BY id').bind(actor.id)
        : c.env.DB.prepare('SELECT s.* FROM spaces s JOIN members m ON m.spaceId=s.id WHERE m.userId=? ORDER BY s.id').bind(actor.id);
  return (await query.all<Space>()).results;
}
/** The space of the address, for whoever can see it or, with `owner`, only for its owner. */
export async function spaceFor(c: Context<AppEnv>, owner = false): Promise<Space> {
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
/** Stops devices with what they have now, before it goes away. When that is only their account, what can go on over USB does. */
export async function stopFirst(c: Context<AppEnv>, devices: string[], leaving: 'device' | 'account' = 'device') {
  const stopped = await Promise.all(devices.map((id) => sessionOf(c.env, id).release(id, leaving)));
  if (stopped.includes(false) && c.req.query('force') !== 'true')
    throw new HTTPException(409, { message: 'stop_unconfirmed' });
}
