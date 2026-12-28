import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  DeviceKeyInputSchema,
  DeviceKeyShotSchema,
  longestMs,
  strictestWarn,
  type Command,
  type DeviceKeyCreated,
  type DeviceKeyShot,
  type DeviceKeyView,
  type Grant,
} from '@concurrent/core';
import { access, refreshAll, type AppEnv } from './access';
import type { Actor } from './auth';
import { body } from './http';
import { wake } from './push';

export const KEY_PREFIX = 'ck_';
const encoder = new TextEncoder();

type Row = {
  id: string;
  spaceId: string;
  deviceId: string;
  userId: string;
  name: string;
  shot: string | null;
  notice: number;
  push: string | null;
  cable: number | null;
  secretHash: string;
  createdAt: number;
};

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newSecret(prefix = ''): string {
  return prefix + base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function canStop(grant: Grant, owner: boolean): boolean {
  if (owner) return true;
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now()) return false;
  return grant.view || grant.vibrate || grant.sound || grant.shock;
}

function canCreateShot(grant: Grant, owner: boolean, shot: DeviceKeyShot): string | null {
  if (owner) return null;
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now()) return 'expired';
  if (![shot.mode, ...(shot.otherModes ?? [])].every((mode) => grant[mode]) || grant.maxIntensity === 0) return 'mode_denied';
  if (shot.intensity > grant.maxIntensity) return 'intensity_exceeded';
  if (shot.durationMs > longestMs(grant)) return 'duration_exceeded';
  return null;
}

function parseShot(raw: string | null): DeviceKeyShot | null {
  return raw ? DeviceKeyShotSchema.parse(JSON.parse(raw)) : null;
}

/** Fail-closed allowlist of routes a per-device key may call. */
export function allowedForDeviceKey(
  method: string,
  path: string,
  actor: Extract<Actor, { kind: 'device_key' }>,
): boolean {
  const base = '/api/v1/devices/' + encodeURIComponent(actor.deviceId);
  if (method === 'GET' && path === base + '/state') return true;
  if (method === 'POST' && path === base + '/stop') return true;
  if (method === 'POST' && path === base + '/commands' && actor.shot !== null) return true;
  if (method === 'DELETE' && path === base + '/keys/self') return true;
  // What it may change is checked with the body, by `allowedToChange`.
  if ((method === 'GET' || method === 'PATCH') && path === base && (actor.notice || actor.cable)) return true;
  if (method === 'GET' && path === base + '/cable' && actor.cable) return true;
  return false;
}

/** A phone holds the others back, lets them go on, or takes the device off. Only the one with the hub on its cable puts it on. */
export const allowedToChange = ({ cable }: { cable: boolean }, change: { name?: string; worn?: boolean; warn?: number | null }) =>
  change.name === undefined && change.warn === undefined && (cable || change.worn !== true);
/** What a per-device key sends for a command: the same, with the warning of its shot. Null when it does not fit the shot (one of its modes, not above intensity/duration). */
export function commandOfShot(shot: DeviceKeyShot | null, command: Command): Command | null {
  if (!shot || command.mode === 'stop') return null;
  const fits =
    (command.mode === shot.mode || !!shot.otherModes?.includes(command.mode)) &&
    command.intensity >= 1 &&
    command.intensity <= shot.intensity &&
    command.durationMs <= shot.durationMs;
  return fits ? { ...command, warn: strictestWarn(command.warn, shot.warn) } : null;
}

export async function verifyDeviceKey(
  db: D1Database,
  token: string,
): Promise<Extract<Actor, { kind: 'device_key' }> | null> {
  if (!token.startsWith(KEY_PREFIX) || token.length < KEY_PREFIX.length + 32 || token.length > 128) return null;
  const secretHash = await hashSecret(token);
  const row = await db
    .prepare('SELECT id, spaceId, deviceId, userId, shot, notice, cable FROM device_keys WHERE secretHash=?')
    .bind(secretHash)
    .first<Pick<Row, 'id' | 'spaceId' | 'deviceId' | 'userId' | 'shot' | 'notice' | 'cable'>>();
  if (!row) return null;
  return {
    kind: 'device_key',
    id: row.id,
    userId: row.userId,
    deviceId: row.deviceId,
    shot: parseShot(row.shot),
    notice: row.notice === 1,
    cable: row.cable !== null,
    expires: Number.MAX_SAFE_INTEGER,
  };
}

function view(row: Pick<Row, 'id' | 'deviceId' | 'userId' | 'name' | 'shot' | 'notice' | 'cable' | 'createdAt'>): DeviceKeyView {
  return {
    id: row.id,
    deviceId: row.deviceId,
    userId: row.userId,
    name: row.name,
    shot: parseShot(row.shot),
    notice: row.notice === 1,
    cable: row.cable !== null,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

async function memberDeviceAccess(c: Context<AppEnv>) {
  const actor = c.get('actor');
  if (actor.kind !== 'member') throw new HTTPException(403, { message: 'member_required' });
  const deviceId = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, actor, deviceId);
  if (!permission || (!permission.owner && !canStop(permission.grant, false))) {
    throw new HTTPException(404, { message: 'device_not_found' });
  }
  return { actor, deviceId, permission };
}

export const deviceKeys = new Hono<AppEnv>();
const listPath = '/devices/:deviceId/keys';
const onePath = listPath + '/:keyId';

deviceKeys.get(listPath, async (c) => {
  const { actor, deviceId, permission } = await memberDeviceAccess(c);
  const query = permission.owner
    ? c.env.DB.prepare(
        'SELECT id, spaceId, deviceId, userId, name, shot, notice, cable, createdAt FROM device_keys WHERE deviceId=? ORDER BY createdAt, id',
      ).bind(deviceId)
    : c.env.DB.prepare(
        'SELECT id, spaceId, deviceId, userId, name, shot, notice, cable, createdAt FROM device_keys WHERE deviceId=? AND userId=? ORDER BY createdAt, id',
      ).bind(deviceId, actor.id);
  const rows = await query.all<Omit<Row, 'secretHash' | 'push'>>();
  return c.json(rows.results.map(view));
});

deviceKeys.post(listPath, async (c) => {
  const { actor, deviceId, permission } = await memberDeviceAccess(c);
  const input = await body(c, DeviceKeyInputSchema);
  const shot = input.shot ?? null;
  if (shot) {
    const refused = canCreateShot(permission.grant, permission.owner, shot);
    if (refused) throw new HTTPException(403, { message: refused });
  }
  if ((input.notice || input.cable) && !permission.owner) throw new HTTPException(403, { message: 'owner_required' });
  const secret = newSecret(KEY_PREFIX);
  const secretHash = await hashSecret(secret);
  const row = {
    id: crypto.randomUUID(),
    spaceId: permission.spaceId,
    deviceId,
    userId: actor.id,
    name: input.name,
    shot: shot ? JSON.stringify(shot) : null,
    notice: input.notice ? 1 : 0,
    push: input.notice?.push ?? null,
    cable: input.cable?.shocker ?? null,
    createdAt: Date.now(),
  };
  const db = c.env.DB;
  const insert = db.prepare(
    'INSERT INTO device_keys(id, spaceId, deviceId, userId, name, shot, notice, push, cable, secretHash, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  ).bind(row.id, row.spaceId, row.deviceId, row.userId, row.name, row.shot, row.notice, row.push, row.cable, secretHash, row.createdAt);
  if (input.cable) {
    // One phone at a time. What is running ends the way it began, and nothing waits for that to be confirmed first.
    await db.batch([db.prepare('DELETE FROM device_keys WHERE deviceId=? AND cable IS NOT NULL').bind(deviceId), insert]);
    await refreshAll(c.env, [deviceId]);
  } else await insert.run();
  c.header('Cache-Control', 'no-store');
  return c.json({ ...view(row), secret } satisfies DeviceKeyCreated, 201);
});

/** A widget that goes takes its key with it, and so does a phone that turns its cable off. It has the secret, and not the id. */
deviceKeys.delete(listPath + '/self', async (c) => {
  const actor = c.get('actor');
  if (actor.kind !== 'device_key') throw new HTTPException(403, { message: 'device_key_required' });
  await c.env.DB.prepare('DELETE FROM device_keys WHERE id=?').bind(actor.id).run();
  if (actor.cable) await refreshAll(c.env, [actor.deviceId]);
  return c.body(null, 204);
});

deviceKeys.delete(onePath, async (c) => {
  const { actor, deviceId, permission } = await memberDeviceAccess(c);
  const keyId = c.req.param('keyId')!;
  const gone = await c.env.DB.prepare('DELETE FROM device_keys WHERE id=? AND deviceId=? AND (? OR userId=?) RETURNING push, cable')
    .bind(keyId, deviceId, permission.owner ? 1 : 0, actor.id)
    .first<Pick<Row, 'push' | 'cable'>>();
  if (!gone) throw new HTTPException(404, { message: 'key_not_found' });
  // Its phone finds the key gone, and takes the notification away.
  if (gone.push) c.executionCtx.waitUntil(wake(c.env, [gone.push]));
  if (gone.cable !== null) await refreshAll(c.env, [deviceId]);
  return c.body(null, 204);
});
