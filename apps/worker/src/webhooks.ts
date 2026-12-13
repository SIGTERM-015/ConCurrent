import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { GrantSchema, type Grant } from '@concurrent/core';
import {
  renderCommand,
  SIGNATURE_HEADER,
  TOLERANCE_SECONDS,
  verifySignature,
  WebhookRulesSchema,
} from '@concurrent/integrations';
import { z } from 'zod';
import { access, type AppEnv } from './access';
import { body } from './resources';

// A webhook is a member of the space named `webhook:<id>` with its own grant on one device. Every mode starts off.
export const closedGrant: Grant = {
  view: true,
  vibrate: false,
  sound: false,
  shock: false,
  maxIntensity: 0,
  maxDuration: 0,
  cooldown: 0,
  games: false,
  webhooks: false,
};
export const WebhookInput = z.strictObject({
  name: z.string().trim().min(1).max(128),
  rules: WebhookRulesSchema,
  grant: GrantSchema.optional(),
});
export const WebhookUpdate = WebhookInput.partial();
const MAX_BODY = 64 * 1024;
const PER_ADDRESS = 120;
const PER_WEBHOOK = 60;

type Row = { id: string; spaceId: string; deviceId: string; name: string; rules: string; salt: string; createdAt: number };
const memberOf = (id: string) => 'webhook:' + id;
const encoder = new TextEncoder();

// The signing secret is derived from the Worker's signing key and a per-webhook salt, so D1 never stores it.
async function secretOf(env: AppEnv['Bindings'], row: Pick<Row, 'id' | 'salt'>) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.GUEST_TOKEN_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`concurrent:webhook:${row.id}:${row.salt}`));
  return 'whsec_' + Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
}
const salt = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

function view(row: Row, grant: Grant) {
  return {
    id: row.id,
    deviceId: row.deviceId,
    name: row.name,
    url: '/hooks/' + row.id,
    rules: JSON.parse(row.rules) as unknown,
    grant,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}
async function ownedDevice(c: Context<AppEnv>) {
  const deviceId = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, c.get('actor'), deviceId);
  if (!permission?.owner) throw new HTTPException(404, { message: 'device_not_found' });
  return { deviceId, spaceId: permission.spaceId };
}
async function grantOf(db: D1Database, row: Row) {
  const policy = await db
    .prepare('SELECT policy FROM grants WHERE deviceId=? AND userId=?')
    .bind(row.deviceId, memberOf(row.id))
    .first<string>('policy');
  return policy ? GrantSchema.parse(JSON.parse(policy)) : closedGrant;
}
async function hook(c: Context<AppEnv>) {
  const { deviceId } = await ownedDevice(c);
  const row = await c.env.DB.prepare('SELECT * FROM webhooks WHERE id=? AND deviceId=?')
    .bind(c.req.param('webhookId'), deviceId)
    .first<Row>();
  if (!row) throw new HTTPException(404, { message: 'webhook_not_found' });
  return row;
}
const putGrant = (db: D1Database, row: Pick<Row, 'id' | 'spaceId' | 'deviceId'>, grant: Grant) =>
  db
    .prepare(
      `INSERT INTO grants(spaceId,deviceId,userId,policy) VALUES (?,?,?,?)
      ON CONFLICT(deviceId,userId) DO UPDATE SET policy=excluded.policy`,
    )
    .bind(row.spaceId, row.deviceId, memberOf(row.id), JSON.stringify(grant));

/** Counts one hit in the current minute and says whether the key is still under `limit`. */
async function underLimit(db: D1Database, key: string, limit: number, now: number) {
  const window = Math.floor(now / 60_000);
  const count = await db
    .prepare(
      `INSERT INTO rate_limits(key,window,count) VALUES (?,?,1)
      ON CONFLICT(key,window) DO UPDATE SET count=count+1 RETURNING count`,
    )
    .bind(key, window)
    .first<number>('count');
  if (count === 1)
    await db.prepare('DELETE FROM rate_limits WHERE window<?').bind(window - 1).run();
  return (count ?? Infinity) <= limit;
}

export const webhooks = new Hono<AppEnv>();
const list = '/api/v1/devices/:deviceId/webhooks';
const one = list + '/:webhookId';

webhooks.get(list, async (c) => {
  const { deviceId } = await ownedDevice(c);
  const rows = await c.env.DB.prepare('SELECT * FROM webhooks WHERE deviceId=? ORDER BY createdAt, id')
    .bind(deviceId)
    .all<Row>();
  return c.json(await Promise.all(rows.results.map(async (row) => view(row, await grantOf(c.env.DB, row)))));
});
webhooks.post(list, async (c) => {
  const device = await ownedDevice(c);
  const input = await body(c, WebhookInput);
  const db = c.env.DB;
  const row: Row = {
    id: crypto.randomUUID(),
    ...device,
    name: input.name,
    rules: JSON.stringify(input.rules),
    salt: salt(),
    createdAt: Date.now(),
  };
  const grant = input.grant ?? closedGrant;
  await db.batch([
    db
      .prepare('INSERT INTO webhooks(id,spaceId,deviceId,name,rules,salt,createdAt) VALUES (?,?,?,?,?,?,?)')
      .bind(row.id, row.spaceId, row.deviceId, row.name, row.rules, row.salt, row.createdAt),
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(memberOf(row.id)),
    db.prepare('INSERT INTO members(spaceId,userId,name) VALUES (?,?,?)').bind(row.spaceId, memberOf(row.id), row.name),
    putGrant(db, row, grant),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ ...view(row, grant), secret: await secretOf(c.env, row) }, 201);
});
webhooks.get(one, async (c) => {
  const row = await hook(c);
  return c.json(view(row, await grantOf(c.env.DB, row)));
});
webhooks.patch(one, async (c) => {
  const row = await hook(c);
  const input = await body(c, WebhookUpdate);
  const db = c.env.DB;
  const next = {
    ...row,
    name: input.name ?? row.name,
    rules: input.rules ? JSON.stringify(input.rules) : row.rules,
  };
  await db.batch([
    db.prepare('UPDATE webhooks SET name=?, rules=? WHERE id=?').bind(next.name, next.rules, row.id),
    db.prepare('UPDATE members SET name=? WHERE spaceId=? AND userId=?').bind(next.name, row.spaceId, memberOf(row.id)),
    ...(input.grant ? [putGrant(db, row, input.grant)] : []),
  ]);
  return c.json(view(next, input.grant ?? (await grantOf(db, row))));
});
webhooks.post(one + '/secret', async (c) => {
  const row = await hook(c);
  const next = { ...row, salt: salt() };
  await c.env.DB.prepare('UPDATE webhooks SET salt=? WHERE id=?').bind(next.salt, row.id).run();
  c.header('Cache-Control', 'no-store');
  return c.json({ secret: await secretOf(c.env, next) });
});
webhooks.delete(one, async (c) => {
  const row = await hook(c);
  await c.env.DB.prepare('DELETE FROM webhooks WHERE id=?').bind(row.id).run();
  return c.body(null, 204);
});

webhooks.post('/hooks/:webhookId', async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const address = c.req.header('CF-Connecting-IP') ?? 'unknown';
  if (!(await underLimit(db, 'ip:' + address, PER_ADDRESS, now))) return c.json({ error: 'rate_limited' }, 429);
  const raw = await c.req.text();
  if (raw.length > MAX_BODY) return c.json({ error: 'payload_too_large' }, 413);
  const row = await db.prepare('SELECT * FROM webhooks WHERE id=?').bind(c.req.param('webhookId')).first<Row>();
  // An unknown webhook and a bad signature look the same to the sender.
  const verified = row
    ? await verifySignature(await secretOf(c.env, row), c.req.header(SIGNATURE_HEADER), raw, Math.floor(now / 1000))
    : ({ ok: false, reason: 'bad_signature' } as const);
  if (!row || !verified.ok) return c.json({ error: verified.ok ? 'bad_signature' : verified.reason }, 401);
  const [, fresh] = await db.batch([
    db.prepare('DELETE FROM webhook_nonces WHERE expiresAt<?').bind(now),
    db
      .prepare('INSERT OR IGNORE INTO webhook_nonces(webhookId,nonce,expiresAt) VALUES (?,?,?)')
      .bind(row.id, verified.nonce, (verified.timestamp + TOLERANCE_SECONDS) * 1000 + 1000),
  ]);
  if (!fresh!.meta.changes) return c.json({ error: 'replayed' }, 409);
  if (!(await underLimit(db, 'hook:' + row.id, PER_WEBHOOK, now))) return c.json({ error: 'rate_limited' }, 429);
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const match = renderCommand(WebhookRulesSchema.parse(JSON.parse(row.rules)), payload);
  if (!match) return c.json({ matched: null });
  // The same device session as `POST /api/v1/devices/:id/commands`, acting as the webhook's member.
  const stub = c.env.SESSIONS.get(c.env.SESSIONS.idFromName(row.deviceId));
  const actor = { kind: 'member', id: memberOf(row.id), expires: now + 60_000 };
  const response = await stub.fetch('https://session.internal/', {
    method: 'POST',
    headers: { 'x-session-client': JSON.stringify({ device: row.deviceId, actor, socket: null }) },
    body: JSON.stringify(match.command),
  });
  const result = (await response.json()) as Record<string, unknown>;
  return c.json({ matched: match.rule, ...result }, response.status as 200);
});

type Route = (
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  summary: string,
  status: number,
  response?: z.ZodType,
  input?: z.ZodType,
) => void;
/** Adds the webhook management routes to the OpenAPI document. */
export function webhookRoutes(route: Route) {
  const hook = z.object({
    id: z.string(),
    deviceId: z.string(),
    name: z.string(),
    url: z.string(),
    rules: WebhookRulesSchema,
    grant: GrantSchema,
    createdAt: z.string(),
  });
  const list = '/devices/{deviceId}/webhooks';
  const one = list + '/{webhookId}';
  route('get', list, 'List webhooks', 200, z.array(hook));
  route('post', list, 'Create a webhook, returns its secret once', 201, hook.extend({ secret: z.string() }), WebhookInput);
  route('get', one, 'Read webhook', 200, hook);
  route('patch', one, 'Update webhook name, rules or grant', 200, hook, WebhookUpdate);
  route('post', one + '/secret', 'Rotate webhook secret, returns it once', 200, z.object({ secret: z.string() }));
  route('delete', one, 'Delete webhook', 204);
}
