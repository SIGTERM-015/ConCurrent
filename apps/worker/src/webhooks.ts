import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { GrantSchema, type Grant } from '@concurrent/core';
import {
  hex,
  hmac,
  renderCommand,
  SIGNATURE_HEADER,
  TOLERANCE_SECONDS,
  verifySignature,
  WebhookRulesSchema,
} from '@concurrent/integrations';
import { z } from 'zod';
import { deviceFor, refreshAll, sessionOf, type AppEnv } from './access';
import { body, reply } from './http';
import { underLimit } from './limits';
import { grantOf, setOwn } from './permissions';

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
export const WebhookViewSchema = z.object({
  id: z.string(),
  deviceId: z.string(),
  name: z.string(),
  url: z.string(),
  rules: WebhookRulesSchema,
  grant: GrantSchema,
  createdAt: z.string(),
});
const MAX_BODY = 64 * 1024;
const PER_ADDRESS = 120;
const PER_WEBHOOK = 60;

type Row = { id: string; spaceId: string; deviceId: string; name: string; rules: string; salt: string; createdAt: number };
const memberOf = (id: string) => 'webhook:' + id;

// The signing secret is derived from the Worker's signing key and a per-webhook salt, so D1 never stores it.
async function secretOf(env: AppEnv['Bindings'], row: Pick<Row, 'id' | 'salt'>) {
  return 'whsec_' + (await hmac(env.GUEST_TOKEN_SECRET, `concurrent:webhook:${row.id}:${row.salt}`));
}
const salt = () => hex(crypto.getRandomValues(new Uint8Array(16)));

function view(row: Row, grant: Grant): z.infer<typeof WebhookViewSchema> {
  return {
    id: row.id,
    deviceId: row.deviceId,
    name: row.name,
    url: '/hooks/' + row.id,
    rules: JSON.parse(row.rules) as z.infer<typeof WebhookRulesSchema>,
    grant,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}
/** Whose grant it is. */
const memberIn = ({ id, spaceId, deviceId }: Row) => ({ spaceId, deviceId, userId: memberOf(id) });
const viewNow = async (db: D1Database, row: Row) => view(row, (await grantOf(db, row.deviceId, memberOf(row.id))) ?? closedGrant);
async function hook(c: Context<AppEnv>) {
  const { deviceId } = await deviceFor(c, 'owner');
  const row = await c.env.DB.prepare('SELECT * FROM webhooks WHERE id=? AND deviceId=?')
    .bind(c.req.param('webhookId'), deviceId)
    .first<Row>();
  if (!row) throw new HTTPException(404, { message: 'webhook_not_found' });
  return row;
}

export const webhooks = new Hono<AppEnv>();
const list = '/api/v1/devices/:deviceId/webhooks';
const one = list + '/:webhookId';

webhooks.get(list, async (c) => {
  const { deviceId } = await deviceFor(c, 'owner');
  const rows = await c.env.DB.prepare('SELECT * FROM webhooks WHERE deviceId=? ORDER BY createdAt, id')
    .bind(deviceId)
    .all<Row>();
  return c.json(await Promise.all(rows.results.map((row) => viewNow(c.env.DB, row))));
});
webhooks.post(list, async (c) => {
  const { deviceId, spaceId } = await deviceFor(c, 'owner');
  const input = await body(c, WebhookInput);
  const db = c.env.DB;
  const row: Row = {
    id: crypto.randomUUID(),
    spaceId,
    deviceId,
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
    ...setOwn(db, memberIn(row), grant),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ ...view(row, grant), secret: await secretOf(c.env, row) }, 201);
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
    ...(input.grant ? setOwn(db, memberIn(row), input.grant) : []),
  ]);
  if (input.grant) await refreshAll(c.env, [row.deviceId]);
  return c.json(await viewNow(db, next));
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
  await refreshAll(c.env, [row.deviceId]);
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
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const match = renderCommand(WebhookRulesSchema.parse(JSON.parse(row.rules)), payload);
  const { mode } = match?.command ?? {};
  if (mode !== 'stop' && !(await underLimit(db, 'hook:' + row.id, PER_WEBHOOK, now)))
    return c.json({ error: 'rate_limited' }, 429);
  if (!match) return c.json({ matched: null });
  const actor = { kind: 'member', id: memberOf(row.id), expires: now + 60_000 } as const;
  const client = { device: row.deviceId, actor, socket: null };
  return reply(c, await sessionOf(c.env, row.deviceId).command(client, match.command), { matched: match.rule });
});
