import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ConsentInputSchema, docsOf, GrantSchema, isOver, MODES, PauseSchema, PUBLIC_NAME, type ConsentAnswer, type ConsentView, type DriverMode, type Grant, type IntegrationView } from '@concurrent/core';
import { readText } from '@concurrent/drivers';
import { z } from 'zod';
import { access, canView, personOf, refreshAll, type AppEnv, type Env } from './access';
import type { Actor } from './auth';
import { base64url, hashSecret, newSecret } from './bytes';
import { body } from './http';
import { pausedAs, readGrant } from './permissions';
import { channelOf } from './version';
import { underLimit } from './limits';

// The OAuth 2.1 authorization server of this API. A person authorises a program on some devices, with a grant for each,
// and the program gets tokens. What a token may do is settled in `access()`, on every command.

export const TOKEN_PREFIX = 'co_';
/** The authorization endpoint is a page of the app: the consent screen. */
export const AUTHORIZE = '/oauth/authorize';
/** Any of them brings `view`, without which a program cannot tell which devices it has. */
export const SCOPES = ['view', ...MODES] as const;
const CODE_MS = 60_000;
const ACCESS_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** A program that does not come back for this long has to ask again. */
const IDLE_MS = 60 * DAY_MS;
/** A registration nobody ever authorised is forgotten after this long. */
const UNUSED_MS = 30 * DAY_MS;
const REGISTRATIONS_A_MINUTE = 30;
const LOOKUPS_A_MINUTE = 30;

/** Fail-closed allowlist of the routes an integration may call. */
const ALLOWED = [/^GET \/api\/v1\/(?:devices|spaces)$/, /^GET \/api\/v1\/spaces\/[^/]+\/devices$/, /^GET \/api\/v1\/devices\/[^/]+(?:\/state|\/live)?$/, /^POST \/api\/v1\/devices\/[^/]+\/(?:commands|stop)$/];
export const allowedForIntegration = (method: string, path: string) => ALLOWED.some((route) => route.test(method + ' ' + path));

export async function verifyIntegration(db: D1Database, token: string): Promise<Extract<Actor, { kind: 'integration' }> | null> {
  const row = await db
    .prepare('SELECT t.id AS session,t.accessExpiresAt AS expires,a.id,a.userId,a.name FROM oauth_tokens t JOIN oauth_authorizations a ON a.id=t.authorizationId WHERE t.accessHash=? AND t.accessExpiresAt>?')
    .bind(await hashSecret(token), Date.now())
    .first<{ session: string; expires: number; id: string; userId: string; name: string }>();
  return row && { kind: 'integration', ...row };
}

// Programs

type Client = { id: string; name: string; redirectUris: string[]; secretHash: string | null };
function parseUrl(text: string) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
/** Schemes that a browser runs, reads or fetches by itself. Any other one belongs to an installed app. */
const NOT_AN_APP = /^(?:javascript|data|vbscript|file|blob|filesystem|about|view-source|intent|ftp|wss?):$/;
const RedirectUri = z.string().max(2048).refine((text) => {
  const url = parseUrl(text);
  if (!url || url.hash || text.includes('#') || url.username || url.password) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' ? LOOPBACK.test(url.hostname) : !NOT_AN_APP.test(url.protocol));
}, 'Must be https, http on localhost, or the scheme of an app, without a fragment');
/** Letters that are not seen could make one name look like another. */
const ClientName = z.string().transform((name) => name.replace(/\p{C}/gu, '').trim().slice(0, 64));
const Registration = z.object({
  client_name: ClientName.optional(),
  redirect_uris: z.array(RedirectUri).min(1).max(20),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_basic', 'client_secret_post']).default('client_secret_basic'),
});
const MetadataDocument = z
  .object({
    client_id: z.string(),
    client_name: ClientName.optional(),
    redirect_uris: Registration.shape.redirect_uris,
    token_endpoint_auth_method: z.string().default('none'),
    token_endpoint_auth_methods_supported: z.array(z.string()).default([]),
  })
  // The only way in that is offered to these is without a secret.
  .refine((document) => [document.token_endpoint_auth_method, ...document.token_endpoint_auth_methods_supported].includes('none'));

/** What a redirect address says about who gets the answer. */
function returnsTo(uri: string) {
  const { protocol, hostname, host } = new URL(uri);
  if (LOOPBACK.test(hostname)) return null;
  return protocol === 'https:' ? host : host ? protocol + '//' + host : protocol.slice(0, -1);
}
/** The same address, letter by letter. A program on the person's own machine takes whichever port is free. */
function sameRedirect(registered: string, asked: string) {
  if (registered === asked) return true;
  const [a, b] = [parseUrl(registered), parseUrl(asked)];
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.test(a.hostname)) return false;
  a.port = b.port = '';
  return a.href === b.href && RedirectUri.safeParse(asked).success;
}

const MAX_DOCUMENT = 16 * 1024;
/** Reads what a program says of itself at the address it has for an id. Whoever sends a person here chose that address. */
async function readDocument(id: string, ownHost: string): Promise<Client | null> {
  const url = parseUrl(id);
  if (!url || url.href !== id || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/') return null;
  if (!PUBLIC_NAME.test(url.hostname) || url.hostname === ownHost) return null;
  try {
    // A redirect could lead anywhere, so it is not followed.
    const signal = AbortSignal.timeout(5000);
    const response = await fetch(url, { redirect: 'manual', signal, headers: { Accept: 'application/json' } });
    if (response.status !== 200) return null;
    const text = await readText(response, MAX_DOCUMENT, signal);
    if (text === null) return null;
    const document = MetadataDocument.parse(JSON.parse(text));
    if (document.client_id !== id) return null;
    return { id, name: document.client_name || url.hostname, redirectUris: document.redirect_uris, secretHash: null };
  } catch {
    return null;
  }
}
const isAddress = (id: string) => id.startsWith('https://');
async function registered(db: D1Database, id: string): Promise<Client | null> {
  const row = await db.prepare('SELECT id,name,redirectUris,secretHash FROM oauth_clients WHERE id=?').bind(id).first<Omit<Client, 'redirectUris'> & { redirectUris: string }>();
  return row && { ...row, redirectUris: JSON.parse(row.redirectUris) as string[] };
}

// The question and the answer

type Question = { client: Client; redirectUri: string; challenge: string; /** Whether it asked for the MCP server. */ mcp: boolean; view: ConsentView };
/** The address of the program with an answer on it. */
function answer(c: Context<AppEnv>, redirectUri: string, state: string | null, what: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries({ ...what, ...(state !== null && { state }), iss: new URL(c.req.url).origin })) url.searchParams.set(name, value);
  return url.href;
}
/** Everything here is one server, so a token serves both. */
const ownResource = (c: Context, resource: string | null | undefined) => {
  const { origin } = new URL(c.req.url);
  return !resource || [origin, origin + '/', origin + '/mcp', origin + '/api/v1'].includes(resource);
};
async function question(c: Context<AppEnv>): Promise<Question> {
  const { id: userId } = personOf(c);
  const { searchParams: query, hostname } = new URL(c.req.url);
  const get = (name: string) => query.get(name);
  const id = get('client_id') ?? '';
  if (isAddress(id) && !(await underLimit(c.env.DB, 'oauth:' + userId, LOOKUPS_A_MINUTE, Date.now()))) throw new HTTPException(429, { message: 'rate_limited' });
  const client = isAddress(id) ? await readDocument(id, hostname) : await registered(c.env.DB, id);
  // Until both are known to be good nothing goes back to that address.
  if (!client) throw new HTTPException(400, { message: 'invalid_client' });
  const redirectUri = get('redirect_uri') ?? '';
  if (!client.redirectUris.some((uri) => sameRedirect(uri, redirectUri))) throw new HTTPException(400, { message: 'invalid_redirect_uri' });

  const asked = (get('scope') ?? 'view').split(' ');
  const challenge = get('code_challenge') ?? '';
  const problem =
    new Set(query.keys()).size !== query.size
      ? 'invalid_request'
      : get('response_type') !== 'code'
        ? 'unsupported_response_type'
        : get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge)
          ? 'invalid_request'
          : !ownResource(c, get('resource'))
            ? 'invalid_target'
            : SCOPES.some((scope) => asked.includes(scope))
              ? null
              : 'invalid_scope';
  return {
    client,
    redirectUri,
    challenge,
    mcp: get('resource') === new URL(c.req.url).origin + '/mcp',
    view: {
      name: client.name,
      returnsTo: returnsTo(redirectUri),
      modes: MODES.filter((mode) => asked.includes(mode)),
      problem,
      back: answer(c, redirectUri, get('state'), { error: problem ?? 'access_denied' }),
    },
  };
}
function checkGrant(grant: Grant, asked: readonly DriverMode[]) {
  if (grant.games || grant.webhooks || MODES.some((mode) => grant[mode] && !asked.includes(mode))) throw new HTTPException(400, { message: 'not_asked' });
  if (isOver(grant)) throw new HTTPException(400, { message: 'expired' });
}

const devicesOf = async (db: D1Database, authorization: string) =>
  (await db.prepare('SELECT deviceId FROM oauth_grants WHERE authorizationId=?').bind(authorization).all<{ deviceId: string }>()).results.map((row) => row.deviceId);
/** Ends an authorisation, with its tokens, its live sockets and whatever it is sending. */
async function revoke(env: Env, authorization: string) {
  const devices = await devicesOf(env.DB, authorization);
  await env.DB.prepare('DELETE FROM oauth_authorizations WHERE id=?').bind(authorization).run();
  await refreshAll(env, devices);
}
/** Forgets what has ended. */
export const sweep = (db: D1Database, now: number) =>
  db.batch([
    // A used code stays a day, to tell when it comes twice.
    db.prepare('DELETE FROM oauth_codes WHERE expiresAt<?').bind(now - DAY_MS),
    db.prepare('DELETE FROM oauth_tokens WHERE expiresAt<?').bind(now),
    db.prepare('DELETE FROM oauth_clients WHERE used=0 AND createdAt<?').bind(now - UNUSED_MS),
    db
      .prepare(
        `DELETE FROM oauth_authorizations WHERE NOT EXISTS (SELECT 1 FROM oauth_grants WHERE authorizationId=oauth_authorizations.id)
        OR (NOT EXISTS (SELECT 1 FROM oauth_tokens WHERE authorizationId=oauth_authorizations.id)
        AND NOT EXISTS (SELECT 1 FROM oauth_codes WHERE authorizationId=oauth_authorizations.id AND used=0 AND expiresAt>?))`,
      )
      .bind(now),
  ]);

/** What the app asks for a person who is signed in. Their token goes in a header, which no other site can make a browser send. */
export const consent = new Hono<AppEnv>();
consent.get('/oauth/request', async (c) => c.json((await question(c)).view));
consent.post('/oauth/request', async (c) => {
  const { client, redirectUri, challenge, mcp, view } = await question(c);
  if (view.problem) throw new HTTPException(400, { message: view.problem });
  const input = await body(c, ConsentInputSchema);
  checkGrant(input.grant, view.modes);
  const actor = personOf(c);
  const db = c.env.DB;
  const devices = [...new Set(input.devices)];
  for (const device of devices) if (!canView(await access(db, actor, device))) throw new HTTPException(404, { message: 'device_not_found' });
  const now = Date.now();
  const code = newSecret('cc_');
  const mine = 'SELECT id FROM oauth_authorizations WHERE userId=?1 AND clientId=?2';
  const before = await db.prepare(mine).bind(actor.id, client.id).first<string>('id');
  const old = before ? await devicesOf(db, before) : [];
  // Asked again, the new answer takes the place of the old one everywhere the program is connected.
  await db.batch([
    db
      .prepare(
        `INSERT INTO oauth_authorizations(id,userId,clientId,name,returnsTo,modes,mcp,createdAt) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(userId,clientId) DO UPDATE SET name=excluded.name,returnsTo=excluded.returnsTo,modes=excluded.modes,mcp=excluded.mcp`,
      )
      .bind(crypto.randomUUID(), actor.id, client.id, client.name, view.returnsTo ?? '', JSON.stringify(view.modes), Number(mcp), now),
    db.prepare(`DELETE FROM oauth_grants WHERE authorizationId=(${mine})`).bind(actor.id, client.id),
    db
      .prepare(
        `INSERT INTO oauth_grants(authorizationId,userId,spaceId,deviceId,policy)
        SELECT (${mine}),?1,spaceId,id,?3 FROM devices WHERE id IN (SELECT value FROM json_each(?4))`,
      )
      .bind(actor.id, client.id, JSON.stringify(input.grant), JSON.stringify(devices)),
    db
      .prepare(`INSERT INTO oauth_codes(hash,authorizationId,redirectUri,challenge,expiresAt) VALUES (?3,(${mine}),?4,?5,?6)`)
      .bind(actor.id, client.id, await hashSecret(code), redirectUri, challenge, now + CODE_MS),
    db.prepare('UPDATE oauth_clients SET used=1 WHERE id=?').bind(client.id),
  ]);
  await refreshAll(c.env, [...new Set([...old, ...devices])]);
  const state = new URL(c.req.url).searchParams.get('state');
  return c.json({ redirect: answer(c, redirectUri, state, { code }) } satisfies ConsentAnswer);
});

const list = '/devices/:deviceId/integrations';
const one = list + '/:integrationId';
type Row = Pick<IntegrationView, 'id' | 'name' | 'userName'> & { returnsTo: string; modes: string; mcp: number; policy: string; userId: string; spaceId: string };
/** The owner of a device sees every integration on it. Anyone else sees the ones they authorised. */
async function integrationsOn(c: Context<AppEnv>, owned = false) {
  const actor = personOf(c);
  const deviceId = c.req.param('deviceId')!;
  const permission = await access(c.env.DB, actor, deviceId);
  if (!permission || (owned && !permission.owner)) throw new HTTPException(404, { message: 'device_not_found' });
  const rows = await c.env.DB.prepare(
    `SELECT a.id,a.name,a.returnsTo,a.modes,a.mcp,a.userId,g.policy,g.spaceId,m.name AS userName FROM oauth_grants g
    JOIN oauth_authorizations a ON a.id=g.authorizationId JOIN members m ON m.spaceId=g.spaceId AND m.userId=g.userId
    WHERE g.deviceId=?1 AND (?2 OR g.userId=?3) AND EXISTS (SELECT 1 FROM oauth_tokens WHERE authorizationId=a.id AND expiresAt>?4)
    ORDER BY a.createdAt,a.id`,
  )
    .bind(deviceId, permission.owner ? 1 : 0, actor.id, Date.now())
    .all<Row>();
  return { actor, deviceId, rows: rows.results };
}
function find<T extends { id: string }>(c: Context<AppEnv>, rows: T[]) {
  const row = rows.find(({ id }) => id === c.req.param('integrationId'));
  if (!row) throw new HTTPException(404, { message: 'integration_not_found' });
  return row;
}
const modesOf = (row: Row) => JSON.parse(row.modes) as DriverMode[];
const viewOf = (row: Row, userId: string, grant: Grant): IntegrationView => ({
  id: row.id,
  name: row.name,
  returnsTo: row.returnsTo || null,
  modes: modesOf(row),
  mcp: row.mcp === 1,
  mine: row.userId === userId,
  userName: row.userName,
  grant,
});
consent.get(list, async (c) => {
  const { actor, rows } = await integrationsOn(c);
  return c.json(rows.map((row) => viewOf(row, actor.id, readGrant(row.policy))));
});
consent.put(one + '/grant', async (c) => {
  const { actor, deviceId, rows } = await integrationsOn(c, true);
  const row = find(c, rows);
  const grant = await body(c, GrantSchema);
  checkGrant(grant, modesOf(row));
  await c.env.DB.prepare('UPDATE oauth_grants SET policy=? WHERE authorizationId=? AND deviceId=?').bind(JSON.stringify(grant), row.id, deviceId).run();
  await refreshAll(c.env, [deviceId]);
  return c.json(viewOf(row, actor.id, grant));
});
consent.patch(one + '/grant', async (c) => {
  const { actor, deviceId, rows } = await integrationsOn(c, true);
  const row = find(c, rows);
  const { paused } = await body(c, PauseSchema);
  const policy = await c.env.DB.prepare(`UPDATE oauth_grants SET policy=${pausedAs('policy', '?1')} WHERE authorizationId=?2 AND deviceId=?3 RETURNING policy`)
    .bind(Number(paused), row.id, deviceId)
    .first<string>('policy');
  if (!policy) throw new HTTPException(404, { message: 'integration_not_found' });
  await refreshAll(c.env, [deviceId]);
  return c.json(viewOf(row, actor.id, readGrant(policy)));
});
consent.delete(one, async (c) => {
  const { actor, rows } = await integrationsOn(c);
  const row = find(c, rows);
  // Whoever authorised it ends all of it. An owner puts what somebody else authorised out of their own devices.
  if (row.userId === actor.id) await revoke(c.env, row.id);
  else {
    const gone = await c.env.DB.prepare('DELETE FROM oauth_grants WHERE authorizationId=? AND spaceId=? RETURNING deviceId').bind(row.id, row.spaceId).all<{ deviceId: string }>();
    await refreshAll(c.env, gone.results.map(({ deviceId }) => deviceId));
  }
  return c.body(null, 204);
});

// What programs call

export const oauth = new Hono<AppEnv>();
oauth.use('/oauth/*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});
oauth.get('/.well-known/oauth-authorization-server', (c) => {
  const { origin } = new URL(c.req.url);
  const methods = ['none', 'client_secret_basic', 'client_secret_post'];
  return c.json({
    issuer: origin,
    authorization_endpoint: origin + AUTHORIZE,
    token_endpoint: origin + '/oauth/token',
    revocation_endpoint: origin + '/oauth/revoke',
    registration_endpoint: origin + '/oauth/register',
    scopes_supported: SCOPES,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: methods,
    revocation_endpoint_auth_methods_supported: methods,
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    service_documentation: docsOf(channelOf(c.env.VERSION)) + 'developers/oauth/',
  });
});
for (const path of ['', '/mcp'])
  oauth.get('/.well-known/oauth-protected-resource' + path, (c) => {
    const { origin } = new URL(c.req.url);
    return c.json({ resource: origin + path, resource_name: 'ConCurrent', authorization_servers: [origin], scopes_supported: SCOPES, bearer_methods_supported: ['header'] });
  });

const refuse = (c: Context, error: string, error_description: string, status: 400 | 401 | 429 = 400) => c.json({ error, error_description }, status);

oauth.post('/oauth/register', async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  if (!(await underLimit(db, 'register:' + (c.req.header('CF-Connecting-IP') ?? 'unknown'), REGISTRATIONS_A_MINUTE, now))) return refuse(c, 'rate_limited', 'Too many registrations. Wait a minute.', 429);
  const input = Registration.safeParse(await c.req.json().catch(() => undefined));
  if (!input.success) {
    const uri = input.error.issues.some(({ path }) => path[0] === 'redirect_uris');
    return refuse(c, uri ? 'invalid_redirect_uri' : 'invalid_client_metadata', z.prettifyError(input.error));
  }
  const { redirect_uris, token_endpoint_auth_method } = input.data;
  const client_name = input.data.client_name || (returnsTo(redirect_uris[0]!) ?? 'localhost');
  const client_id = crypto.randomUUID();
  const client_secret = token_endpoint_auth_method === 'none' ? null : newSecret('cs_');
  await db
    .prepare('INSERT INTO oauth_clients(id,name,redirectUris,secretHash,createdAt) VALUES (?,?,?,?,?)')
    .bind(client_id, client_name, JSON.stringify(redirect_uris), client_secret && (await hashSecret(client_secret)), now)
    .run();
  return c.json(
    {
      client_id,
      ...(client_secret && { client_secret, client_secret_expires_at: 0 }),
      client_id_issued_at: Math.floor(now / 1000),
      client_name,
      redirect_uris,
      token_endpoint_auth_method,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    201,
  );
});

/** The form of a request, where nothing may come twice. */
async function form(c: Context<AppEnv>) {
  const fields = new URLSearchParams(await c.req.text());
  return new Set(fields.keys()).size === fields.size ? Object.fromEntries(fields) : null;
}
/** The id of the program that calls, once it has proved to be it. One that has no secret only says who it is. */
async function caller(c: Context<AppEnv>, fields: Record<string, string>): Promise<string | null> {
  let { client_id: id = '', client_secret: secret } = fields;
  const basic = /^Basic ([\w+/=-]+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
  if (basic) {
    try {
      const [name = '', word = ''] = atob(basic).split(':').map((part) => decodeURIComponent(part.replace(/\+/g, ' ')));
      if ((id && id !== name) || secret !== undefined) return null;
      [id, secret] = [name, word];
    } catch {
      return null;
    }
  }
  if (isAddress(id)) return secret ? null : id;
  const client = await registered(c.env.DB, id);
  if (!client) return null;
  return client.secretHash === null || (secret && client.secretHash === (await hashSecret(secret))) ? client.id : null;
}
const unknownCaller = (c: Context) => {
  c.header('WWW-Authenticate', 'Basic realm="oauth"');
  return refuse(c, 'invalid_client', 'Unknown client_id, or wrong client_secret', 401);
};

const REFRESH = /^cr_([\w-]{43})\.[\w-]{43}$/;
/** The row of a refresh token, whether it is the current one or an old one. */
const rowOf = async (token: string) => {
  const line = REFRESH.exec(token)?.[1];
  return line ? hashSecret(line) : null;
};
async function newTokens(line: string, now: number) {
  const access = newSecret(TOKEN_PREFIX);
  const refresh = `cr_${line}.${newSecret()}`;
  return { access, refresh, values: [await hashSecret(access), now + ACCESS_MS, await hashSecret(refresh), now + IDLE_MS] as const };
}
async function tokenAnswer(c: Context<AppEnv>, authorization: string, { access, refresh }: { access: string; refresh: string }) {
  const rows = await c.env.DB.prepare('SELECT policy FROM oauth_grants WHERE authorizationId=?').bind(authorization).all<{ policy: string }>();
  const grants = rows.results.map(({ policy }) => readGrant(policy));
  const scope = SCOPES.filter((name) => name === 'view' || grants.some((grant) => grant[name])).join(' ');
  return c.json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope });
}

oauth.post('/oauth/token', async (c) => {
  const fields = await form(c);
  if (!fields) return refuse(c, 'invalid_request', 'A parameter came twice');
  if (!ownResource(c, fields.resource)) return refuse(c, 'invalid_target', 'That resource is not of this server');
  const client = await caller(c, fields);
  if (!client) return unknownCaller(c);
  const db = c.env.DB;
  const now = Date.now();

  if (fields.grant_type === 'authorization_code') {
    const bad = () => refuse(c, 'invalid_grant', 'The code is wrong, used or late, or it was given to another client_id, redirect_uri or code_challenge');
    const hash = await hashSecret(fields.code ?? '');
    const row = await db
      .prepare('SELECT o.authorizationId,o.redirectUri,o.challenge,o.used,o.expiresAt,a.clientId FROM oauth_codes o JOIN oauth_authorizations a ON a.id=o.authorizationId WHERE o.hash=? AND o.expiresAt>?')
      .bind(hash, now - DAY_MS)
      .first<{ authorizationId: string; redirectUri: string; challenge: string; used: number; expiresAt: number; clientId: string }>();
    if (!row || row.clientId !== client || (fields.redirect_uri ?? row.redirectUri) !== row.redirectUri) return bad();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fields.code_verifier ?? ''));
    if (base64url(digest) !== row.challenge) return bad();
    const line = newSecret();
    const tokens = await newTokens(line, now);
    // Both at once, so that of two requests with one code only one gets tokens.
    const [made] = await db.batch([
      db
        .prepare(
          `INSERT INTO oauth_tokens(id,authorizationId,accessHash,accessExpiresAt,refreshHash,expiresAt)
          SELECT ?1,authorizationId,?2,?3,?4,?5 FROM oauth_codes WHERE hash=?6 AND used=0 AND expiresAt>?7`,
        )
        .bind(await hashSecret(line), ...tokens.values, hash, now),
      db.prepare('UPDATE oauth_codes SET used=1 WHERE hash=? AND expiresAt>?').bind(hash, now),
    ]);
    if (!made!.meta.changes) {
      // Twice, and with the verifier: somebody copied both. One that only comes late has given nothing to anybody.
      if (row.used || row.expiresAt > now) await revoke(c.env, row.authorizationId);
      return bad();
    }
    return tokenAnswer(c, row.authorizationId, tokens);
  }

  if (fields.grant_type === 'refresh_token') {
    const token = fields.refresh_token ?? '';
    const bad = () => refuse(c, 'invalid_grant', 'The refresh token has ended, was revoked or was already used');
    const id = await rowOf(token);
    const row =
      id &&
      (await db
        .prepare('SELECT t.authorizationId,a.clientId FROM oauth_tokens t JOIN oauth_authorizations a ON a.id=t.authorizationId WHERE t.id=? AND t.expiresAt>?')
        .bind(id, now)
        .first<{ authorizationId: string; clientId: string }>());
    if (!row || row.clientId !== client) return bad();
    const tokens = await newTokens(REFRESH.exec(token)![1]!, now);
    const swapped = await db
      .prepare('UPDATE oauth_tokens SET accessHash=?,accessExpiresAt=?,refreshHash=?,expiresAt=? WHERE id=? AND refreshHash=?')
      .bind(...tokens.values, id, await hashSecret(token))
      .run();
    if (!swapped.meta.changes) {
      // One of this row that is no longer the current one: two hold it, and there is no telling which is the thief.
      await revoke(c.env, row.authorizationId);
      return bad();
    }
    return tokenAnswer(c, row.authorizationId, tokens);
  }
  return refuse(c, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
});

/** A program that disconnects. Any of its two tokens ends both, and the authorisation when it was the last place. */
oauth.post('/oauth/revoke', async (c) => {
  const fields = await form(c);
  if (!fields?.token) return refuse(c, 'invalid_request', 'Send the token once');
  const client = await caller(c, fields);
  if (!client) return unknownCaller(c);
  const db = c.env.DB;
  const gone = await db
    .prepare('DELETE FROM oauth_tokens WHERE (id=?1 OR accessHash=?2) AND authorizationId IN (SELECT id FROM oauth_authorizations WHERE clientId=?3) RETURNING authorizationId')
    .bind((await rowOf(fields.token)) ?? '', await hashSecret(fields.token), client)
    .first<string>('authorizationId');
  // One that was not found is as revoked as it can be.
  if (gone) {
    const devices = await devicesOf(db, gone);
    await sweep(db, Date.now());
    await refreshAll(c.env, devices);
  }
  return c.body(null, 200);
});
