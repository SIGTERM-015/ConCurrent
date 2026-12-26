import { AccountSchema, type Account, type Device, type DeviceDriver, type DeviceLink } from '@concurrent/core';
import { createDriver, listShockers } from '@concurrent/drivers';
import { HTTPException } from 'hono/http-exception';
import type { Env } from './access';
import { seal, unseal } from './credentials';

/** For requests that do not bring a limit of their own. */
const TIMEOUT_MS = 3000;
const deps = (env: Env, kind: Account['kind']) => ({
  fetch: (url: string | URL | Request, init?: RequestInit) =>
    fetch(url, { ...init, redirect: 'manual', signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
  baseUrl: (kind === 'pishock' ? env.PISHOCK_BASE_URL : env.OPENSHOCK_BASE_URL) || undefined,
});
const accountOf = async (env: Env, row: { id: string; ciphertext: string }) =>
  AccountSchema.parse(JSON.parse(await unseal(env.CREDENTIALS_KEY, row.id, row.ciphertext)));

export async function linkDevice(env: Env, device: Device, link: DeviceLink) {
  const connection = await env.DB.prepare('SELECT id,ciphertext FROM connections WHERE id=? AND spaceId=? AND kind=?')
    .bind(link.connectionId, device.spaceId, device.kind)
    .first<{ id: string; ciphertext: string }>();
  if (!connection) throw new HTTPException(400, { message: 'invalid_link' });
  const account = await accountOf(env, connection);
  try {
    createDriver(account, link.remoteId);
  } catch {
    throw new HTTPException(400, { message: 'invalid_link' });
  }
  const remote = await seal(env.CREDENTIALS_KEY, device.id + '/' + link.connectionId, link.remoteId);
  await env.DB.prepare(
    `INSERT INTO device_connections(deviceId,connectionId,spaceId,kind,remoteCiphertext)
    VALUES (?,?,?,?,?) ON CONFLICT(deviceId) DO UPDATE SET connectionId=excluded.connectionId,remoteCiphertext=excluded.remoteCiphertext`,
  )
    .bind(device.id, link.connectionId, device.spaceId, device.kind, remote)
    .run();
}

export async function isLinked(db: D1Database, deviceId: string) {
  return (await db.prepare('SELECT 1 FROM device_connections WHERE deviceId=?').bind(deviceId).first()) !== null;
}

/** Changes whenever the device is linked again. Null without an account. */
export async function linkOf(db: D1Database, deviceId: string) {
  return db
    .prepare("SELECT connectionId || '/' || remoteCiphertext AS link FROM device_connections WHERE deviceId=?")
    .bind(deviceId)
    .first<string>('link');
}

export type LinkedDriver = DeviceDriver & { link: string; sealedAccount: string };

/**
 * The provider driver of a linked device, or null when it has no account. `known` is returned again while the link
 * and the account are the same, because a driver may hold a connection to the provider.
 */
export async function connectedDriver(env: Env, deviceId: string, known: LinkedDriver | null = null): Promise<LinkedDriver | null> {
  const row = await env.DB.prepare(
    `SELECT c.id,c.ciphertext,l.remoteCiphertext FROM device_connections l
    JOIN connections c ON c.id=l.connectionId WHERE l.deviceId=?`,
  )
    .bind(deviceId)
    .first<{ id: string; ciphertext: string; remoteCiphertext: string }>();
  if (!row) return null;
  const link = row.id + '/' + row.remoteCiphertext;
  if (known?.link === link && known.sealedAccount === row.ciphertext) return known;
  const account = await accountOf(env, row);
  const remoteId = await unseal(env.CREDENTIALS_KEY, deviceId + '/' + row.id, row.remoteCiphertext);
  return Object.assign(createDriver(account, remoteId, deps(env, account.kind)), { link, sealedAccount: row.ciphertext });
}

export async function shockersOf(env: Env, spaceId: string, connectionId: string) {
  const row = await env.DB.prepare('SELECT id,ciphertext FROM connections WHERE id=? AND spaceId=?')
    .bind(connectionId, spaceId)
    .first<{ id: string; ciphertext: string }>();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
  const account = await accountOf(env, row);
  const list = await listShockers(account, deps(env, account.kind));
  if (!list.ok) throw new HTTPException(502, { message: 'provider_error', cause: list.error });
  return list.shockers;
}
