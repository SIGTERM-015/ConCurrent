import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  checkCommand,
  DeviceKeyInputSchema,
  DeviceKeyShotSchema,
  isOver,
  longestMs,
  strictestWarn,
  type Command,
  type DeviceKeyCreated,
  type DeviceKeyShot,
  type DeviceKeyView,
  type Grant,
} from '@concurrent/core';
import { access, personOf, refreshAll, sessionOf, type AppEnv } from './access';
import type { Actor } from './auth';
import { hashSecret, newSecret } from './bytes';
import { saveCableKey } from './connections';
import { body } from './http';
import { wake } from './push';

export const KEY_PREFIX = 'ck_';
const DAY_MS = 86_400_000;

type Row = {
  id: string;
  spaceId: string;
  deviceId: string;
  userId: string;
  name: string;
  shot: string | null;
  widget: number;
  notice: number;
  push: string | null;
  cable: number | null;
  secretHash: string;
  createdAt: number;
  /** To the day, and only of what a phone or a computer uses by itself: widgets, notifications and cables. */
  usedAt: number | null;
};

function canCreateShot(grant: Grant, owner: boolean, shot: DeviceKeyShot): string | null {
  if (owner) return null;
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

/** A phone holds the others back, lets them go on, or takes the device off. Only one with a key for a cable puts it on. */
export const allowedToChange = ({ cable }: { cable: boolean }, change: { worn?: boolean }) =>
  Object.keys(change).every((key) => ['worn', 'paused', 'pausedUntil'].includes(key)) && (cable || change.worn !== true);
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
    .prepare('SELECT id, deviceId, userId, shot, widget, notice, cable, usedAt FROM device_keys WHERE secretHash=?')
    .bind(secretHash)
    .first<Pick<Row, 'id' | 'deviceId' | 'userId' | 'shot' | 'widget' | 'notice' | 'cable' | 'usedAt'>>();
  if (!row) return null;
  const now = Date.now();
  if ((row.widget || row.notice || row.cable !== null) && (row.usedAt ?? 0) < now - DAY_MS) await db.prepare('UPDATE device_keys SET usedAt=? WHERE id=?').bind(now, row.id).run();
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

function view(row: Pick<Row, 'id' | 'deviceId' | 'userId' | 'name' | 'shot' | 'widget' | 'notice' | 'cable' | 'createdAt'>): DeviceKeyView {
  return {
    id: row.id,
    deviceId: row.deviceId,
    userId: row.userId,
    name: row.name,
    shot: parseShot(row.shot),
    widget: row.widget === 1,
    notice: row.notice === 1,
    cable: row.cable !== null,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

async function memberDeviceAccess(c: Context<AppEnv>) {
  const actor = personOf(c);
  const deviceId = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, actor, deviceId);
  // Every key can stop, so whoever makes one has to be able to.
  if (!permission || isOver(permission.grant) || !checkCommand(permission, { mode: 'stop' }, Date.now(), null).allowed) throw new HTTPException(404, { message: 'device_not_found' });
  return { actor, deviceId, permission };
}

export const deviceKeys = new Hono<AppEnv>();
const listPath = '/devices/:deviceId/keys';
const onePath = listPath + '/:keyId';

deviceKeys.get(listPath, async (c) => {
  const { actor, deviceId, permission } = await memberDeviceAccess(c);
  const query = permission.owner
    ? c.env.DB.prepare(
        'SELECT id, spaceId, deviceId, userId, name, shot, widget, notice, cable, createdAt FROM device_keys WHERE deviceId=? ORDER BY createdAt, id',
      ).bind(deviceId)
    : c.env.DB.prepare(
        'SELECT id, spaceId, deviceId, userId, name, shot, widget, notice, cable, createdAt FROM device_keys WHERE deviceId=? AND userId=? ORDER BY createdAt, id',
      ).bind(deviceId, actor.id);
  const rows = await query.all<Omit<Row, 'secretHash' | 'push' | 'usedAt'>>();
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
  if (input.id && (await c.env.DB.prepare('SELECT 1 FROM device_keys WHERE id=?').bind(input.id).first())) throw new HTTPException(409, { message: 'key_exists' });
  const row = {
    id: input.id ?? crypto.randomUUID(),
    spaceId: permission.spaceId,
    deviceId,
    userId: actor.id,
    name: input.name,
    shot: shot ? JSON.stringify(shot) : null,
    widget: input.widget ? 1 : 0,
    notice: input.notice ? 1 : 0,
    push: input.notice?.push ?? null,
    cable: input.cable?.shocker ?? null,
    model: input.cable && 'model' in input.cable ? input.cable.model : null,
    createdAt: Date.now(),
  };
  const save = (where = 'true', ...values: unknown[]) =>
    c.env.DB.prepare(`INSERT INTO device_keys(id, spaceId, deviceId, userId, name, shot, widget, notice, push, cable, model, secretHash, createdAt) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${where}`)
      .bind(row.id, row.spaceId, row.deviceId, row.userId, row.name, row.shot, row.widget, row.notice, row.push, row.cable, row.model, secretHash, row.createdAt, ...values);
  if (input.cable) {
    await saveCableKey(c.env, deviceId, input.cable, { id: row.id, save });
    // The device has another way to its hub.
    await refreshAll(c.env, [deviceId]);
  } else if (row.push) {
    // A browser has one address, so this takes the place of the one that its phone had, also when nobody there remembers it.
    await c.env.DB.batch([c.env.DB.prepare('DELETE FROM device_keys WHERE deviceId=? AND push=?').bind(deviceId, row.push), save()]);
  } else await save().run();
  c.header('Cache-Control', 'no-store');
  return c.json({ ...view(row), secret } satisfies DeviceKeyCreated, 201);
});

/**
 * Another secret for the key of a cable, which ends the one before. A computer keeps none, so it asks for one each time that its page
 * opens. The key stays the same: nothing is left behind, also when the answer never comes, and no provider has to say its number again.
 */
deviceKeys.post(onePath + '/secret', async (c) => {
  const { actor, deviceId } = await memberDeviceAccess(c);
  const secret = newSecret(KEY_PREFIX);
  const row = await c.env.DB.prepare(
    `UPDATE device_keys SET secretHash=?, usedAt=? WHERE id=? AND deviceId=? AND userId=? AND cable IS NOT NULL
    RETURNING id, deviceId, userId, name, shot, widget, notice, cable, createdAt`,
  )
    .bind(await hashSecret(secret), Date.now(), c.req.param('keyId')!, deviceId, actor.id)
    .first<Parameters<typeof view>[0]>();
  if (!row) throw new HTTPException(404, { message: 'key_not_found' });
  await sessionOf(c.env, deviceId).unplugKey(row.id);
  c.header('Cache-Control', 'no-store');
  return c.json({ ...view(row), secret } satisfies DeviceKeyCreated);
});

/** A phone uses the key of a widget or a notification every quarter of an hour, and the first time as soon as it has it. */
const NEVER_USED_MS = DAY_MS;
const LEFT_MS = 30 * DAY_MS;
/**
 * The key of a cable is only used while the hub is on it, and that may be once in a season. A phone whose key went has to be set up
 * again by hand, so this is much longer than any pause between two uses. Those from before `usedAt` count from when they were made.
 */
const CABLE_LEFT_MS = 180 * DAY_MS;
/** The keys that a phone never got, and those that it or a browser left behind: the app was removed, its data deleted or the phone is no more. */
export const sweepKeys = (db: D1Database, now: number) =>
  db.batch([
    db.prepare('DELETE FROM device_keys WHERE (widget=1 OR notice=1) AND CASE WHEN usedAt IS NULL THEN createdAt<?1 ELSE usedAt<?2 END').bind(now - NEVER_USED_MS, now - LEFT_MS),
    db.prepare('DELETE FROM device_keys WHERE cable IS NOT NULL AND COALESCE(usedAt,createdAt)<?').bind(now - CABLE_LEFT_MS),
  ]);

/** A widget that goes takes its key with it, and so does a phone that turns its cable off. It has the secret, and not the id. */
deviceKeys.delete(listPath + '/self', async (c) => {
  const actor = c.get('actor');
  if (actor.kind !== 'device_key') throw new HTTPException(403, { message: 'device_key_required' });
  await c.env.DB.prepare('DELETE FROM device_keys WHERE id=?').bind(actor.id).run();
  await refreshAll(c.env, [actor.deviceId]);
  return c.body(null, 204);
});

deviceKeys.delete(onePath, async (c) => {
  const { actor, deviceId, permission } = await memberDeviceAccess(c);
  const keyId = c.req.param('keyId')!;
  const gone = await c.env.DB.prepare('DELETE FROM device_keys WHERE id=? AND deviceId=? AND (? OR userId=?) RETURNING push')
    .bind(keyId, deviceId, permission.owner ? 1 : 0, actor.id)
    .first<Pick<Row, 'push'>>();
  if (!gone) throw new HTTPException(404, { message: 'key_not_found' });
  // Its phone finds the key gone, and takes the notification away.
  if (gone.push) c.executionCtx.waitUntil(wake(c.env, [gone.push]));
  await refreshAll(c.env, [deviceId]);
  return c.body(null, 204);
});
