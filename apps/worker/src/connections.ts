import { AccountSchema, ConnectionInputSchema, radioFrom, radioId, RadioSchema, type Account, type ConnectionView, type Device, type DeviceDriver, type DeviceLink, type DriverCommand, type DriverDependencies, type DriverKind, type Radio, type Way } from '@concurrent/core';
import { createDriver, greetOpenShock, listShockers, numberOf, radioOf, timingFor, type SendResult } from '@concurrent/drivers';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { refreshAll, spaceFor, stopFirst, type AppEnv, type Env } from './access';
import { hashSecret } from './bytes';
import { seal, unseal } from './credentials';
import { body } from './http';
import { endHubs, HUB_OFFLINE, hubDriver } from './hubs';
import { underLimit } from './limits';

/** For requests that do not bring a limit of their own. */
const TIMEOUT_MS = 3000;
const deps = (env: Env, kind: Account['kind']) => ({
  fetch: (url: string | URL | Request, init?: RequestInit) =>
    fetch(url, { ...init, redirect: 'manual', signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
  baseUrl: (kind === 'pishock' ? env.PISHOCK_BASE_URL : env.OPENSHOCK_BASE_URL) || undefined,
});
const accountOf = async (env: Env, row: { id: string; ciphertext: string }) =>
  AccountSchema.parse(JSON.parse(await unseal(env.CREDENTIALS_KEY, row.id, row.ciphertext)));

/** The address that somebody gave for their account. It has to say that it is OpenShock before anything is kept or sent there. */
async function checkServer(env: Env, account: Account, ownHost: string) {
  if (account.kind !== 'openshock' || account.server === undefined) return;
  if (new URL(account.server).hostname === ownHost) throw new HTTPException(400, { message: 'invalid_server' });
  const greeting = await greetOpenShock(account.server, deps(env, account.kind));
  if (!greeting.ok) throw new HTTPException(502, { message: 'provider_error', cause: greeting.error });
}
const serverOf = (account: Account) => (account.kind === 'openshock' ? (account.server ?? null) : null);
/** Null too when the account cannot be read. Its owner has to see it, to delete it. */
const storedServer = (env: Env, row: { id: string; ciphertext: string }) => accountOf(env, row).then(serverOf, () => null);

/**
 * A device is one shocker, whichever way: or else pulling out a cable would move what somebody feels to somebody else. The keys
 * that it has for the cable of another one go away, and all of them when nobody says which one it is now.
 */
const onlyShocker = (db: D1Database, deviceId: string, shocker: number | null) =>
  db.prepare('DELETE FROM device_keys WHERE deviceId=? AND cable IS NOT NULL AND cable IS NOT ?').bind(deviceId, shocker);
const sameModel = (db: D1Database, deviceId: string, model: Radio['model']) =>
  db.prepare('UPDATE device_keys SET model=? WHERE deviceId=? AND cable IS NOT NULL').bind(model, deviceId);

export async function linkDevice(env: Env, device: Device, link: DeviceLink) {
  const connection = await env.DB.prepare(
    `SELECT id,ciphertext,tokenHash IS NOT NULL AS hub,EXISTS(SELECT 1 FROM device_keys WHERE deviceId=? AND cable IS NOT NULL) AS cabled
    FROM connections WHERE id=? AND spaceId=? AND kind=?`,
  )
    .bind(device.id, link.connectionId, device.spaceId, device.kind)
    .first<{ id: string; ciphertext: string; hub: number; cabled: number }>();
  if (!connection) throw new HTTPException(400, { message: 'invalid_link' });
  if (connection.hub) {
    const radio = radioFrom(link.remoteId);
    if (!radio) throw new HTTPException(400, { message: 'invalid_link' });
    await env.DB.batch([await saveLink(env, device, link), onlyShocker(env.DB, device.id, radio.shocker), sameModel(env.DB, device.id, radio.model)]);
    return;
  }
  const account = await accountOf(env, connection);
  try {
    createDriver(account, link.remoteId);
  } catch {
    throw new HTTPException(400, { message: 'invalid_link' });
  }
  const [save, asked] = await Promise.all([saveLink(env, device, link), numberOf(account, link.remoteId, deps(env, account.kind))]);
  // A moment later it may say that the cable is of the same one. Without a cable there is nothing to lose.
  if (!asked.ok && connection.cabled) throw new HTTPException(502, { message: 'provider_error', cause: asked.error });
  await env.DB.batch([save, onlyShocker(env.DB, device.id, asked.ok ? asked.number : null)]);
}
const saveLink = async (env: Env, device: Device, { connectionId, remoteId }: DeviceLink) =>
  env.DB.prepare(
    `INSERT INTO device_connections(deviceId,connectionId,spaceId,kind,remoteCiphertext)
    VALUES (?,?,?,?,?) ON CONFLICT(deviceId) DO UPDATE SET connectionId=excluded.connectionId,remoteCiphertext=excluded.remoteCiphertext`,
  ).bind(device.id, connectionId, device.spaceId, device.kind, await seal(env.CREDENTIALS_KEY, device.id + '/' + connectionId, remoteId));

/**
 * The shocker is called something else by radio: on its hub, when that one is of this server, and on every cable. False when it
 * has neither, or was linked to something else meanwhile.
 */
export async function setRadio(env: Env, deviceId: string, { account, cables }: Ways, radio: Radio) {
  const before = account?.remoteCiphertext ?? null;
  const keys = env.DB.prepare(
    'UPDATE device_keys SET cable=?2,model=?3 WHERE deviceId=?1 AND cable IS NOT NULL AND (SELECT remoteCiphertext FROM device_connections WHERE deviceId=?1) IS ?4',
  ).bind(deviceId, radio.shocker, radio.model, before);
  if (!account) return cables.length > 0 && (await keys.run()).meta.changes > 0;
  const remote = await seal(env.CREDENTIALS_KEY, deviceId + '/' + account.id, radioId(radio));
  const [, link] = await env.DB.batch([keys, env.DB.prepare('UPDATE device_connections SET remoteCiphertext=?3 WHERE deviceId=?1 AND remoteCiphertext=?2').bind(deviceId, before, remote)]);
  return link!.meta.changes > 0;
}

/** Puts `key`, a row for the cable of this shocker, next to an account of the same one, or nothing. */
export async function saveCableKey(env: Env, deviceId: string, { shocker, model: said }: { shocker: number; model?: Radio['model'] }, key: { id: string; save: (where: string, ...values: unknown[]) => D1PreparedStatement }) {
  // Another turn when the device was linked again while its account was asked.
  while (true) {
    const { kind, account } = await waysOf(env.DB, deviceId);
    let model = said;
    if (account?.hub) {
      const radio = await radioFor(env, deviceId, account);
      if (radio?.shocker !== shocker) throw new HTTPException(409, { message: 'other_shocker' });
      ({ model } = radio);
    } else if (account) {
      const asked = await askAbout(env, deviceId, account, numberOf).catch(() => {
        throw new HTTPException(503, { message: 'credentials_unavailable' });
      });
      if (!asked.ok) throw new HTTPException(502, { message: 'provider_error', cause: asked.error });
      if (asked.number === null) throw new HTTPException(409, { message: 'unknown_shocker' });
      if (asked.number !== shocker) throw new HTTPException(409, { message: 'other_shocker' });
    }
    const [saved] = await env.DB.batch([
      key.save(`EXISTS(SELECT 1 FROM devices WHERE id=? AND kind=?) AND (SELECT remoteCiphertext FROM device_connections WHERE deviceId=?) IS ?`, deviceId, kind, deviceId, account?.remoteCiphertext ?? null),
      env.DB.prepare('DELETE FROM device_keys WHERE deviceId=?1 AND cable IS NOT NULL AND cable<>?2 AND EXISTS(SELECT 1 FROM device_keys WHERE id=?3)').bind(deviceId, shocker, key.id),
      // It is the same shocker for the others, so its kind is the same too.
      env.DB.prepare('UPDATE device_keys SET model=?2 WHERE deviceId=?1 AND cable IS NOT NULL AND EXISTS(SELECT 1 FROM device_keys WHERE id=?3)').bind(deviceId, model ?? null, key.id),
    ]);
    if (saved!.meta.changes) return;
    if (!(await env.DB.prepare('SELECT 1 FROM devices WHERE id=?').bind(deviceId).first())) throw new HTTPException(404, { message: 'device_not_found' });
  }
}

/** What went wrong, as the API says it. `detail` is safe to show. */
export type Failure = { error: string; detail?: string };
/** `link` changes whenever the device is linked again. With `hub` it is a hub of this server, and there is no account. */
type Linked = { link: string; id: string; hub: boolean; ciphertext: string; remoteCiphertext: string };
/**
 * The ways to the hub of a device: the keys of the phones and computers that can have it on their cable, and its account.
 * `shocker` is the number that those keys have, and `radio` the whole call with OpenShock. Null without any, and when keys
 * from before do not agree.
 */
export type Ways = { kind: DriverKind; cables: string[]; shocker: number | null; radio: Radio | null; account: Linked | null };

/** Everything in one read, so nobody sees half of a change. A device that is gone has no way. */
export async function waysOf(db: D1Database, deviceId: string): Promise<Ways> {
  const row = await db
    .prepare(
      `SELECT d.kind,c.id,c.ciphertext,c.tokenHash IS NOT NULL AS hub,l.remoteCiphertext,
      (SELECT json_group_array(id) FROM device_keys WHERE deviceId=d.id AND cable IS NOT NULL) AS cables,
      (SELECT CASE WHEN MIN(cable)=MAX(cable) THEN MIN(cable) END FROM device_keys WHERE deviceId=d.id) AS shocker,
      (SELECT MIN(model) FROM device_keys WHERE deviceId=d.id AND cable IS NOT NULL) AS model
      FROM devices d LEFT JOIN device_connections l ON l.deviceId=d.id LEFT JOIN connections c ON c.id=l.connectionId WHERE d.id=?`,
    )
    .bind(deviceId)
    .first<{ kind: DriverKind; cables: string; shocker: number | null; model: string | null; hub: number } & (Omit<Linked, 'link' | 'hub'> | { id: null })>();
  if (!row) return { kind: 'pishock', cables: [], shocker: null, radio: null, account: null };
  const { kind, cables, shocker, model, hub, ...account } = row;
  const radio = kind === 'openshock' ? (RadioSchema.safeParse({ shocker, model }).data ?? null) : null;
  return { kind, cables: JSON.parse(cables), shocker, radio, account: account.id === null ? null : { ...account, hub: hub === 1, link: account.id + '/' + account.remoteCiphertext } };
}

const remoteIdOf = (env: Env, deviceId: string, { id, remoteCiphertext }: Linked) =>
  unseal(env.CREDENTIALS_KEY, deviceId + '/' + id, remoteCiphertext);
/** The number of the shocker in the hub of its owner. Null for a share. */
export async function shockerOf(env: Env, deviceId: string, linked: Linked) {
  const remoteId = await remoteIdOf(env, deviceId, linked);
  const number = /^shocker:(\d+)$/.exec(remoteId)?.[1];
  return number ? Number(number) : (radioFrom(remoteId)?.shocker ?? null);
}
/** Asks the account of a device about its shocker. */
async function askAbout<T>(env: Env, deviceId: string, linked: Linked, ask: (account: Account, remoteId: string, deps: DriverDependencies) => Promise<T>) {
  const [account, remoteId] = await Promise.all([accountOf(env, linked), remoteIdOf(env, deviceId, linked)]);
  return ask(account, remoteId, deps(env, account.kind));
}
/** How the shocker is called by radio, when its account or its hub says it. */
export const radioFor = async (env: Env, deviceId: string, linked: Linked) => (linked.hub ? radioFrom(await remoteIdOf(env, deviceId, linked)) : askAbout(env, deviceId, linked, radioOf));

/** A driver that is one of the ways to the hub of a device. The simulator, for a device without any, has no `way`. */
export type Lane = Omit<DeviceDriver, 'send' | 'stop'> & {
  send(command: DriverCommand): Promise<SendResult>;
  stop(): Promise<SendResult>;
  readonly way: Way | null;
  /** Another one leads somewhere else. */
  readonly link: string;
  /** Why nothing can go this way now, or null when it may. */
  readonly down: Failure | null;
  /** Whose limit of requests it uses, which its other devices use too. Undefined when there is no such limit. */
  readonly quota?: string;
};
export type AccountLane = Lane & {
  way: 'wifi';
  down: Failure | null;
  sealedAccount: string;
  /** Finds out whether its hub is there, which `down` says from then on. Null when there is nothing to ask, also while it was there less than `holdsMs` ago. */
  look(holdsMs: number): Promise<void> | null;
  /** Somebody else knows whether its hub is there. Null when nobody does. */
  found(online: boolean | null): void;
  /** What was found out in the last minute. Null when nobody could say. */
  said(): boolean | null;
};
/** For how long the list of devices repeats what was said of a hub. */
const SAID_MS = 60_000;

/**
 * The provider driver of a linked device. `known` is returned again while the link and the account are the same,
 * because a driver may hold a connection to the provider.
 */
export async function driverOf(env: Env, deviceId: string, linked: Linked, known: AccountLane | null = null): Promise<AccountLane> {
  const { link, ciphertext, hub } = linked;
  if (known?.link === link && known.sealedAccount === ciphertext) return known;
  const [account, remoteId] = await Promise.all([hub ? null : accountOf(env, linked), remoteIdOf(env, deviceId, linked)]);
  const driver = account ? createDriver(account, remoteId, deps(env, account.kind)) : hubDriver(env, linked.id, radioFrom(remoteId)!);
  // One that somebody linked twice, in two spaces or as two connections, is still one for OpenShock.
  const quota = account?.kind === 'openshock' ? await hashSecret(JSON.stringify([account.server, account.apiToken])) : undefined;
  let askedAt = -Infinity;
  let answer: boolean | null = null;
  let asking: Promise<void> | null = null;
  const lane: AccountLane = Object.assign(driver, {
    way: 'wifi' as const,
    link,
    down: null,
    quota,
    sealedAccount: ciphertext,
    // OpenShock takes an order for a hub that is offline as if it had arrived. PiShock cannot say.
    look(holdsMs: number) {
      if (driver.kind === 'pishock' || (!lane.down && Date.now() - askedAt < holdsMs)) return null;
      return (asking ??= driver
        .status()
        .then(({ online }) => lane.found(online))
        // One that failed is not the answer for ever.
        .finally(() => {
          asking = null;
        }));
    },
    found(online: boolean | null) {
      askedAt = Date.now();
      answer = online;
      lane.down = online === false ? { error: 'send_failed', detail: hub ? HUB_OFFLINE : 'OpenShock hub is offline' } : null;
    },
    said: () => (Date.now() - askedAt < SAID_MS ? answer : null),
  });
  return lane;
}
/** Stands in for an account that cannot be read. The other way does not suffer for it. */
export function unreadable(kind: DriverKind, { link }: Linked): Lane {
  const failed = async () => ({ ok: false as const, error: 'Stored credentials cannot be read' });
  return {
    kind,
    way: 'wifi',
    link,
    down: { error: 'credentials_unavailable' },
    timing: timingFor(kind),
    send: failed,
    stop: failed,
    warm() {},
    status: async () => ({ online: false }),
  };
}

async function shockersOf(env: Env, spaceId: string, connectionId: string) {
  // A hub does not know which shockers it has.
  const row = await env.DB.prepare('SELECT id,ciphertext FROM connections WHERE id=? AND spaceId=? AND tokenHash IS NULL')
    .bind(connectionId, spaceId)
    .first<{ id: string; ciphertext: string }>();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
  const account = await accountOf(env, row);
  const list = await listShockers(account, deps(env, account.kind));
  if (!list.ok) throw new HTTPException(502, { message: 'provider_error', cause: list.error });
  return list.shockers;
}

export const connections = new Hono<AppEnv>();
const listPath = '/spaces/:spaceId/connections';
const SERVERS_A_MINUTE = 30;
connections.get(listPath, async (c) => {
  const space = await spaceFor(c, true);
  const rows = await c.env.DB.prepare(
    `SELECT c.id,c.kind,c.label,c.createdAt,c.ciphertext,c.tokenHash IS NOT NULL AS hub,
    (SELECT json_group_array(deviceId ORDER BY deviceId) FROM device_connections WHERE connectionId=c.id) AS devices
    FROM connections c WHERE spaceId=? ORDER BY c.id`,
  )
    .bind(space.id)
    .all<{ id: string; kind: Device['kind']; label: string; createdAt: string; ciphertext: string; hub: number; devices: string }>();
  return c.json(
    await Promise.all(
      rows.results.map(async ({ devices, ciphertext, hub, ...info }): Promise<ConnectionView> => ({ ...info, hub: hub === 1, server: hub ? null : await storedServer(c.env, { id: info.id, ciphertext }), deviceIds: JSON.parse(devices) as string[] })),
    ),
  );
});
connections.post(listPath, async (c) => {
  const space = await spaceFor(c, true);
  const { label, account } = await body(c, ConnectionInputSchema);
  const { kind } = account;
  const server = serverOf(account);
  // This server reads an address that somebody typed.
  if (server && !(await underLimit(c.env.DB, 'server:' + space.ownerId, SERVERS_A_MINUTE, Date.now()))) throw new HTTPException(429, { message: 'rate_limited' });
  await checkServer(c.env, account, new URL(c.req.url).hostname);
  const id = crypto.randomUUID();
  const ciphertext = await seal(c.env.CREDENTIALS_KEY, id, JSON.stringify(account));
  const createdAt = new Date().toISOString();
  await c.env.DB.prepare(
    'INSERT INTO connections(id,spaceId,kind,label,createdAt,ciphertext) VALUES (?,?,?,?,?,?)',
  )
    .bind(id, space.id, kind, label, createdAt, ciphertext)
    .run();
  return c.json({ id, kind, label, server, hub: false, createdAt, deviceIds: [] } satisfies ConnectionView, 201);
});
connections.get(listPath + '/:connectionId/shockers', async (c) => {
  const space = await spaceFor(c, true);
  return c.json(await shockersOf(c.env, space.id, c.req.param('connectionId')!));
});
connections.delete(listPath + '/:connectionId', async (c) => {
  const space = await spaceFor(c, true);
  const id = c.req.param('connectionId')!;
  const linked = await c.env.DB.prepare('SELECT deviceId FROM device_connections WHERE connectionId=? AND spaceId=?')
    .bind(id, space.id)
    .all<{ deviceId: string }>();
  const devices = linked.results.map((row) => row.deviceId);
  await stopFirst(c, devices, 'account');
  const gone = await c.env.DB.prepare('DELETE FROM connections WHERE spaceId=? AND id=? RETURNING tokenHash').bind(space.id, id).first<{ tokenHash: string | null }>();
  if (!gone) throw new HTTPException(404, { message: 'not_found' });
  if (gone.tokenHash) await endHubs(c.env, [id]);
  await refreshAll(c.env, devices);
  return c.body(null, 204);
});
