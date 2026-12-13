import {
  createDriver,
  DEFAULT_OPENSHOCK_BASE_URL,
  DEFAULT_PISHOCK_BASE_URL,
  driverConfigSchema,
} from '@concurrent/drivers';
import type { Device, DeviceDriver } from '@concurrent/core';
import { HTTPException } from 'hono/http-exception';
import { seal, unseal } from './credentials';
import type { Env } from './access';
import { z } from 'zod';

export function checkEndpoint(config: z.output<typeof driverConfigSchema>) {
  const expected = config.kind === 'pishock' ? DEFAULT_PISHOCK_BASE_URL : DEFAULT_OPENSHOCK_BASE_URL;
  if (config.baseUrl.replace(/\/$/, '') !== expected)
    throw new HTTPException(400, { message: 'invalid_endpoint' });
}

export async function linkDevice(env: Env, device: Device, link: { connectionId: string; remoteId: string }) {
  const connection = await env.DB.prepare('SELECT id FROM connections WHERE id=? AND spaceId=? AND kind=?')
    .bind(link.connectionId, device.spaceId, device.kind)
    .first();
  if (!connection || (device.kind === 'openshock' && !z.uuid().safeParse(link.remoteId).success))
    throw new HTTPException(400, { message: 'invalid_link' });
  const remote = await seal(env.CREDENTIALS_KEY, device.id + '/' + link.connectionId, link.remoteId);
  return env.DB.prepare(
    `INSERT INTO device_connections(deviceId,connectionId,spaceId,kind,remoteCiphertext)
    VALUES (?,?,?,?,?) ON CONFLICT(deviceId) DO UPDATE SET connectionId=excluded.connectionId,remoteCiphertext=excluded.remoteCiphertext`,
  ).bind(device.id, link.connectionId, device.spaceId, device.kind, remote);
}

export async function connectedDriver(
  env: Env,
  deviceId: string,
): Promise<DeviceDriver | null> {
  const row = await env.DB.prepare(
    `SELECT c.id,c.ciphertext,l.remoteCiphertext FROM device_connections l
    JOIN connections c ON c.id=l.connectionId WHERE l.deviceId=?`,
  )
    .bind(deviceId)
    .first<{ id: string; ciphertext: string; remoteCiphertext: string }>();
  if (!row) return null;
  const config = driverConfigSchema.parse(
    JSON.parse(await unseal(env.CREDENTIALS_KEY, row.id, row.ciphertext)),
  );
  const remote = await unseal(env.CREDENTIALS_KEY, deviceId + '/' + row.id, row.remoteCiphertext);
  return createDriver(
    config.kind === 'pishock' ? { ...config, shareCode: remote } : { ...config, shockerId: remote },
    { fetch: (url, init) => fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(3000) }) },
  );
}
