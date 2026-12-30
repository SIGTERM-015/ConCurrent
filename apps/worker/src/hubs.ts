// The hubs with OpenShock that have this server as their own: how their owner makes one, what each asks for, and the way to its
// shockers. OpenShock calls what they talk to a gateway. Their socket is in src/hub-session.ts.
import { HUB_PREFIX, HUB_TIMING, HubInputSchema, type DeviceDriver, type HubCreated, type HubView, type Radio } from '@concurrent/core';
import type { SendResult } from '@concurrent/drivers';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { sessionOf, spaceFor, type AppEnv, type Env } from './access';
import { hashSecret, newSecret } from './bytes';
import { body } from './http';
import type { HubOrder } from './hub-wire';

export const HUB_OFFLINE = 'The hub is offline';
export const NO_ANSWER = 'The hub did not answer';

export const hubOf = (env: Env, hub: string) => env.HUBS.get(env.HUBS.idFromName(hub));
/** The hash of the token of a hub. Null when it is gone. */
export const tokenOf = (db: D1Database, hub: string) => db.prepare('SELECT tokenHash FROM connections WHERE id=?').bind(hub).first<string>('tokenHash');
/** Those in the spaces of `where`, which has one `?`. */
export const hubsIn = async (db: D1Database, where: string, value: string) =>
  (await db.prepare(`SELECT id FROM connections WHERE tokenHash IS NOT NULL AND spaceId IN (${where})`).bind(value).all<{ id: string }>()).results.map(({ id }) => id);
/** Once their tokens open nothing, so that they do not come back. One that cannot be told finds out with its next ping. */
export const endHubs = (env: Env, hubs: string[]) =>
  Promise.all(
    hubs.map((id) =>
      hubOf(env, id)
        .end()
        .catch((error) => console.error('hub', error)),
    ),
  );

/** The way to one shocker of a hub. */
export function hubDriver(env: Env, hub: string, radio: Radio): DeviceDriver & { send(command: Parameters<DeviceDriver['send']>[0]): Promise<SendResult> } {
  // The object of the hub starts again with every new version, whatever it was doing.
  const send = (order: HubOrder) => hubOf(env, hub).send(radio, order).catch((): SendResult => ({ ok: false, error: NO_ANSWER, unsure: true }));
  return {
    kind: 'openshock',
    timing: HUB_TIMING,
    send: ({ mode, intensity, durationMs }) => send({ mode, intensity, ms: Math.min(durationMs, HUB_TIMING.pulseMs) }),
    stop: () => send({ mode: 'stop', intensity: 0, ms: HUB_TIMING.minMs }),
    /** The hub keeps its socket open and its shockers awake. */
    warm() {},
    status: async () => ({ online: await hubOf(env, hub).online() }),
  };
}

// For the owner

export const hubs = new Hono<AppEnv>();
const onePath = '/spaces/:spaceId/hubs/:hubId';
/** How many a hub may have been given without coming with one. The oldest go. */
const MOST_TOKENS = 8;
/** How long a hub has to come with a token. A new one may take hours to find a network. The one that it came with has no end. */
const WAITS_MS = 86_400_000;
/** In place of the hash of a hub that never came. No token has this one. */
const NOT_YET = 'none:';
/** In SQL, whether the token `t` still opens something. One without an end was written by the Worker from before. */
const waits = (now: string) => `(t.expiresAt IS NULL OR t.expiresAt>${now})`;
export const sweepHubTokens = (db: D1Database, now: number) =>
  db.batch([
    db.prepare('DELETE FROM hub_new_tokens WHERE expiresAt<=?').bind(now),
    db.prepare('UPDATE hub_new_tokens SET expiresAt=? WHERE expiresAt IS NULL').bind(now + WAITS_MS),
  ]);
hubs.put(onePath, async (c) => {
  const space = await spaceFor(c, true);
  const id = z.uuid().safeParse(c.req.param('hubId')).data;
  if (!id) throw new HTTPException(400, { message: 'invalid_id' });
  const { name } = await body(c, HubInputSchema);
  const secret = newSecret(HUB_PREFIX);
  const hash = await hashSecret(secret);
  const now = Date.now();
  const db = c.env.DB;
  const [made] = await db.batch<{ createdAt: string; devices: string }>([
    db
      .prepare(
        `INSERT INTO connections(id,spaceId,kind,label,createdAt,ciphertext,tokenHash) VALUES (?1,?2,'openshock',?3,?4,'','${NOT_YET}' || ?1)
        ON CONFLICT(id) DO UPDATE SET label=?3 WHERE spaceId=?2 AND tokenHash IS NOT NULL
        RETURNING createdAt,(SELECT json_group_array(deviceId ORDER BY deviceId) FROM device_connections WHERE connectionId=?1) AS devices`,
      )
      .bind(id, space.id, name, new Date(now).toISOString()),
    db.prepare('INSERT INTO hub_new_tokens(connectionId,hash,expiresAt) SELECT id,?3,?4 FROM connections WHERE id=?1 AND spaceId=?2 AND tokenHash IS NOT NULL').bind(id, space.id, hash, now + WAITS_MS),
    db.prepare('DELETE FROM hub_new_tokens WHERE connectionId=?1 AND id NOT IN (SELECT id FROM hub_new_tokens WHERE connectionId=?1 ORDER BY id DESC LIMIT ?2)').bind(id, MOST_TOKENS),
  ]);
  const saved = made!.results[0];
  // It is something else, or of somebody else.
  if (!saved) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ id, kind: 'openshock', label: name, server: null, hub: true, createdAt: saved.createdAt, deviceIds: JSON.parse(saved.devices), secret } satisfies HubCreated);
});
hubs.get(onePath, async (c) => {
  const space = await spaceFor(c, true);
  const id = c.req.param('hubId');
  const row = await c.env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM hub_new_tokens t WHERE t.connectionId=?1 AND ${waits('?3')}) AS pending FROM connections WHERE id=?1 AND spaceId=?2 AND tokenHash IS NOT NULL`)
    .bind(id, space.id, Date.now())
    .first<{ pending: number }>();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ ...(await hubOf(c.env, id).view()), pending: row.pending === 1 } satisfies HubView);
});

// For the hubs, at the addresses that their firmware has written in it

/** What `HubSession` is told of the hub that opens its socket. */
export type HubCall = { hub: string; token: string; firmware: string | null };
export const gateway = new Hono<AppEnv>();
/**
 * The hub with the token that it sends. One that is told that its token is wrong waits for 5 minutes, and with most other
 * errors it asks again every second. So when the database fails it is told to slow down.
 */
async function callerOf(c: Context<AppEnv>, header: string) {
  c.header('Cache-Control', 'no-store');
  const token = c.req.header(header) ?? '';
  // It may be the one that it had for OpenShock, which nobody else has to see.
  if (!token.startsWith(HUB_PREFIX) || token.length > 128) throw new HTTPException(401, { message: 'unauthorized' });
  const hash = await hashSecret(token);
  const row = await c.env.DB.prepare(
    `SELECT id,label,NULL AS newer FROM connections WHERE tokenHash=?1
    UNION ALL SELECT c.id,c.label,t.id FROM hub_new_tokens t JOIN connections c ON c.id=t.connectionId WHERE t.hash=?1 AND ${waits('?2')}`,
  )
    .bind(hash, Date.now())
    .first<{ id: string; label: string; newer: number | null }>()
    .then(async (row) => {
      if (row?.newer) await renew(c.env, row.id, row.newer, hash);
      return row;
    })
    .catch(() => {
      throw new HTTPException(429, { message: 'state_unavailable' });
    });
  if (!row) throw new HTTPException(401, { message: 'unauthorized' });
  return { id: row.id, label: row.label, hash };
}
/** The hub came with a newer token, so the ones before end, and what plays on its old socket ends first. */
async function renew(env: Env, hub: string, newer: number, hash: string) {
  const linked = await env.DB.prepare('SELECT deviceId FROM device_connections WHERE connectionId=?').bind(hub).all<{ deviceId: string }>();
  await Promise.all(linked.results.map(({ deviceId }) => sessionOf(env, deviceId).release(deviceId, 'account').catch(() => false)));
  await env.DB.batch([
    env.DB.prepare('UPDATE connections SET tokenHash=?3 WHERE id=?1 AND EXISTS(SELECT 1 FROM hub_new_tokens WHERE id=?2)').bind(hub, newer, hash),
    env.DB.prepare('DELETE FROM hub_new_tokens WHERE connectionId=? AND id<=?').bind(hub, newer),
  ]);
  await endHubs(env, [hub]);
}
const SOCKET = '/2/ws/hub';
/** Asked by the command of the hub that changes its server. It does not say that it is OpenShock, because it has no accounts. */
gateway.get('/1', (c) => c.json({ message: 'ConCurrent', data: { version: c.env.VERSION, commit: '', currentTime: new Date().toISOString() } }));
gateway.get('/1/device/self', async (c) => {
  const { id, label } = await callerOf(c, 'DeviceToken');
  // It only prints its shockers.
  return c.json({ data: { id, name: label, shockers: [] } });
});
gateway.get('/2/device/assignLCG', async (c) => {
  await callerOf(c, 'DeviceToken');
  return c.json({ host: new URL(c.req.url).hostname, port: 443, path: SOCKET, country: 'XX' });
});
gateway.get(SOCKET, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'websocket_required' }, 426);
  const { id, hash } = await callerOf(c, 'Device-Token');
  const firmware = /^[\w.+-]{1,64}$/.exec(c.req.header('Firmware-Version') ?? '')?.[0] ?? null;
  return hubOf(c.env, id).fetch('https://hub.internal/', { headers: { Upgrade: 'websocket', 'x-hub': JSON.stringify({ hub: id, token: hash, firmware } satisfies HubCall) } });
});
