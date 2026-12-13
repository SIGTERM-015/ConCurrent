import { GrantSchema, InvitationSchema, type Grant, type Space } from '@concurrent/core';
import type { Actor, AuthEnv } from './auth';

export type Env = AuthEnv & {
  VERSION: string;
  DB: D1Database;
  SESSIONS: DurableObjectNamespace;
  ASSETS?: Fetcher;
};
export type AppEnv = { Bindings: Env; Variables: { actor: Actor } };
export type Access = { spaceId: string; owner: boolean; grant: Grant };
const ownerGrant: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: false,
  maxIntensity: 100,
  maxDuration: 60,
  cooldown: 0,
  games: false,
  webhooks: false,
};

export async function guestInvitation(db: D1Database, actor: Extract<Actor, { kind: 'guest' }>) {
  const row = await db
    .prepare('SELECT payload FROM invitations WHERE id=? AND spaceId=? AND revoked=0')
    .bind(actor.id, actor.space)
    .first<string>('payload');
  if (!row) return null;
  const invitation = InvitationSchema.parse(JSON.parse(row));
  return invitation.kind === 'guest' && Date.parse(invitation.grant.expiresAt) > Date.now()
    ? invitation
    : null;
}

export async function access(db: D1Database, actor: Actor, device: string): Promise<Access | null> {
  if (actor.expires <= Date.now()) return null;
  const space = await db
    .prepare('SELECT s.* FROM spaces s JOIN devices d ON s.id=d.spaceId WHERE d.id=?')
    .bind(device)
    .first<Space>();
  if (!space) return null;
  if (actor.kind === 'guest') {
    if (actor.space !== space.id) return null;
    const invitation = await guestInvitation(db, actor);
    return invitation?.devices.includes(device)
      ? { spaceId: space.id, owner: false, grant: invitation.grant }
      : null;
  }
  if (space.ownerId === actor.id) return { spaceId: space.id, owner: true, grant: ownerGrant };
  const policy = await db
    .prepare('SELECT policy FROM grants WHERE deviceId=? AND userId=?')
    .bind(device, actor.id)
    .first<string>('policy');
  return policy ? { spaceId: space.id, owner: false, grant: GrantSchema.parse(JSON.parse(policy)) } : null;
}
export function canView(a: Access | null): a is Access {
  return !!a?.grant.view && (!a.grant.expiresAt || Date.parse(a.grant.expiresAt) > Date.now());
}
