import { GrantSchema, InvitationSchema, meet, strictestWarn, type Device, type Grant, type Space, type Standing } from '@concurrent/core';
import type { Actor, AuthEnv } from './auth';
import type { DeviceSession } from './session';

export type Env = AuthEnv & {
  /** Webhook secrets derive from it. */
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
  ASSETS?: Fetcher;
};
export type AppEnv = { Bindings: Env; Variables: { actor: Actor } };
export type Access = Standing & { kind: Device['kind']; spaceId: string };
/** What the owner has set on a device, as D1 keeps it. */
export type Held = { worn: number; paused: number; pausedUntil: number | null; warn: number | null };
export const ownerGrant: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 100,
  maxDuration: null,
  cooldown: 0,
  games: true,
  webhooks: true,
};

export const GUEST_PREFIX = 'cg_';
/** A guest's token is the code of their link, and maybe `_` and an id their browser made up. */
const GUEST_TOKEN = /^cg_([0-9A-Z]{4}(?:-[0-9A-Z]{4}){2})(?:_([\w-]{1,64}))?$/;
export async function verifyGuest(db: D1Database, token: string): Promise<Extract<Actor, { kind: 'guest' }> | null> {
  const [, id, visitor = ''] = GUEST_TOKEN.exec(token) ?? [];
  if (!id) return null;
  const space = await db.prepare('SELECT spaceId FROM invitations WHERE id=?').bind(id).first<string>('spaceId');
  if (!space) return null;
  // The invitation says when it ends, and the owner can change that.
  const actor = { kind: 'guest', id, visitor, space, expires: Number.MAX_SAFE_INTEGER } as const;
  return (await guestInvitation(db, actor)) ? actor : null;
}
export async function guestInvitation(db: D1Database, actor: Extract<Actor, { kind: 'guest' }>) {
  const row = await db
    .prepare('SELECT payload FROM invitations WHERE id=? AND spaceId=? AND revoked=0')
    .bind(actor.id, actor.space)
    .first<string>('payload');
  if (!row) return null;
  const invitation = InvitationSchema.parse(JSON.parse(row));
  const { expiresAt } = invitation.grant;
  return invitation.kind !== 'member' && (!expiresAt || Date.parse(expiresAt) > Date.now()) ? invitation : null;
}

export async function access(db: D1Database, actor: Actor, device: string): Promise<Access | null> {
  if (actor.expires <= Date.now()) return null;
  const space = await db
    .prepare('SELECT s.*, d.kind, d.worn, d.paused, d.pausedUntil, d.warn FROM spaces s JOIN devices d ON s.id=d.spaceId WHERE d.id=?')
    .bind(device)
    .first<Space & Pick<Device, 'kind'> & Held>();
  if (!space) return null;
  const here = { kind: space.kind, spaceId: space.id, worn: space.worn === 1 };
  const lent = (grant: Grant): Access => ({ ...here, owner: false, grant: held(grant, space) });
  if (actor.kind === 'guest') {
    if (actor.space !== space.id) return null;
    const invitation = await guestInvitation(db, actor);
    return invitation?.devices.includes(device) ? lent(invitation.grant) : null;
  }
  if (actor.kind === 'device_key') {
    if (actor.deviceId !== device) return null;
    const exists = await db
      .prepare('SELECT 1 FROM device_keys WHERE id=? AND deviceId=? AND userId=?')
      .bind(actor.id, device, actor.userId)
      .first();
    if (!exists) return null;
    return access(db, { kind: 'member', id: actor.userId, expires: actor.expires }, device);
  }
  if (actor.kind === 'integration') {
    const policy = await db
      .prepare('SELECT g.policy FROM oauth_tokens t JOIN oauth_grants g ON g.authorizationId=t.authorizationId WHERE t.id=? AND g.deviceId=?')
      .bind(actor.session, device)
      .first<string>('policy');
    const person = policy && (await access(db, { kind: 'member', id: actor.userId, expires: actor.expires }, device));
    // Never the owner, even when the owner authorised it: it has limits, and a pause holds it back.
    return person ? lent(meet(person.grant, GrantSchema.parse(JSON.parse(policy)))) : null;
  }
  if (space.ownerId === actor.id) return { ...here, owner: true, grant: ownerGrant };
  const policy = await db
    .prepare('SELECT policy FROM grants WHERE deviceId=? AND userId=?')
    .bind(device, actor.id)
    .first<string>('policy');
  return policy ? lent(GrantSchema.parse(JSON.parse(policy))) : null;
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
  return !!a?.grant.view && (!a.grant.expiresAt || Date.parse(a.grant.expiresAt) > Date.now());
}
