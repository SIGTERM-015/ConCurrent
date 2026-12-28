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

type Linked = { id: string; ciphertext: string; remoteCiphertext: string };
/** `link` changes whenever the device is linked again, and whenever its hub goes on or off a cable. */
type Way = { link: string } & (({ cable: 0 } & Linked) | ({ cable: 1 } & (Linked | { id: null })));

/**
 * Where everything for a device goes: to the phone that has its hub on a cable, or else to its provider account. Null
 * without either. It is one read, so nobody sees half of a change.
 */
export async function wayOf(db: D1Database, deviceId: string) {
  return db
    .prepare(
      `SELECT COALESCE(k.id,c.id || '/' || l.remoteCiphertext) AS link,k.id IS NOT NULL AS cable,c.id,c.ciphertext,l.remoteCiphertext
      FROM devices d LEFT JOIN device_keys k ON k.deviceId=d.id AND k.cable IS NOT NULL
      LEFT JOIN device_connections l ON l.deviceId=d.id LEFT JOIN connections c ON c.id=l.connectionId
      WHERE d.id=? AND COALESCE(k.id,c.id) IS NOT NULL`,
    )
    .bind(deviceId)
    .first<Way>();
}
export const linkOf = async (db: D1Database, deviceId: string) => (await wayOf(db, deviceId))?.link ?? null;

const remoteIdOf = (env: Env, deviceId: string, { id, remoteCiphertext }: Linked) =>
  unseal(env.CREDENTIALS_KEY, deviceId + '/' + id, remoteCiphertext);
/** The number of the shocker in the hub of its owner. Null for a share, and without an account. */
export async function shockerOf(env: Env, deviceId: string, way: Way) {
  const number = way.id !== null && /^shocker:(\d+)$/.exec(await remoteIdOf(env, deviceId, way))?.[1];
  return number ? Number(number) : null;
}

export type LinkedDriver = DeviceDriver & { link: string; sealedAccount?: string };

/**
 * The provider driver of a linked device. `known` is returned again while the link and the account are the same,
 * because a driver may hold a connection to the provider.
 */
export async function driverOf(env: Env, deviceId: string, way: Extract<Way, { cable: 0 }>, known: LinkedDriver | null = null): Promise<LinkedDriver> {
  const { link, ciphertext } = way;
  if (known?.link === link && known.sealedAccount === ciphertext) return known;
  const [account, remoteId] = await Promise.all([accountOf(env, way), remoteIdOf(env, deviceId, way)]);
  return Object.assign(createDriver(account, remoteId, deps(env, account.kind)), { link, sealedAccount: ciphertext });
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
