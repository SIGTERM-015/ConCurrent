import './openapi-init';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { API_KEY_PREFIX, BEARER_PROTOCOL, CommandSchema, GUEST_PREFIX, SOCKET_PROTOCOL, type ConfigView } from '@concurrent/core';
import { clerkIssuer, createVerifier } from './auth';
import { sessionOf, verifyGuest, type AppEnv } from './access';
import type { Client } from './history';
import { body, reply } from './http';
import { allowedForDeviceKey, commandOfShot, deviceKeys, KEY_PREFIX, verifyDeviceKey } from './keys';
import { connections } from './connections';
import { gateway, hubs } from './hubs';
import { invitations, previewInvitation } from './invitations';
import { resources } from './resources';
import { llms } from './llms';
import { openapi } from './openapi';
import { channelOf } from './version';
import { AUTHORIZE, allowedForIntegration, consent, oauth, TOKEN_PREFIX, verifyIntegration } from './oauth';
import { mcp } from './mcp';
import { webhooks } from './webhooks';
import { page } from './page';

export function createApp(fetcher: typeof fetch = fetch) {
  const app = new Hono<AppEnv>();
  const verify = createVerifier(fetcher);
  app.onError((error, c) =>
    error instanceof HTTPException
      ? c.json({ error: error.message, ...(typeof error.cause === 'string' && { detail: error.cause }) }, error.status)
      : c.json({ error: 'internal_error' }, 500),
  );
  app.get('/healthz', (c) =>
    c.json({ ok: true, name: 'concurrent', version: c.env.VERSION, channel: channelOf(c.env.VERSION) }),
  );
  app.get('/config', (c) => {
    const key = c.env.CLERK_PUBLISHABLE_KEY;
    c.header('Cache-Control', 'no-store');
    return c.json({
      clerkPublishableKey: clerkIssuer(key) ? key : null,
      version: c.env.VERSION,
      channel: channelOf(c.env.VERSION),
    } satisfies ConfigView);
  });
  app.get('/openapi.json', (c) => c.json(openapi()));
  app.get('/llms.txt', (c) => c.text(llms(new URL(c.req.url).origin, c.env.VERSION)));
  app.get('/.well-known/assetlinks.json', (c) => {
    const fingerprints = (c.env.ANDROID_CERT_SHA256 ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (fingerprints.length === 0) return c.json({ error: 'not_found' }, 404);
    return c.json(
      ['app.concurrent.android', 'app.concurrent.android.nightly'].map((name) => ({
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: name, sha256_cert_fingerprints: fingerprints },
      })),
    );
  });
  app.get('/api/v1/invitations/:invitationId', previewInvitation);
  app.use('/api/v1/*', async (c, next) => {
    const protocols =
      c.req
        .header('Sec-WebSocket-Protocol')
        ?.split(',')
        .map((p) => p.trim()) ?? [];
    // Pages cannot set headers on a WebSocket.
    const socket =
      c.req.method === 'GET' &&
      /^\/api\/v1\/devices\/[^/]+\/(?:live|cable)$/.test(c.req.path) &&
      c.req.header('Upgrade')?.toLowerCase() === 'websocket';
    const authorization = c.req.header('Authorization');
    const token =
      authorization !== undefined
        ? authorization.match(/^Bearer ([^ ]+)$/i)?.[1]
        : socket
          ? protocols.find((p) => p.startsWith(BEARER_PROTOCOL))?.slice(BEARER_PROTOCOL.length)
          : undefined;
    const actor = token
      ? token.startsWith(KEY_PREFIX)
        ? await verifyDeviceKey(c.env.DB, token)
        : token.startsWith(API_KEY_PREFIX) || token.startsWith(GUEST_PREFIX)
          ? await verifyGuest(c.env.DB, token)
          : token.startsWith(TOKEN_PREFIX)
            ? await verifyIntegration(c.env.DB, token)
            : await verify(token, c.env, new URL(c.req.url).origin)
      : null;
    if (!actor) return c.json({ error: 'unauthorized' }, 401);
    if (actor.kind === 'device_key' && !allowedForDeviceKey(c.req.method, c.req.path, actor))
      return c.json({ error: 'forbidden' }, 403);
    if (actor.kind === 'integration' && !allowedForIntegration(c.req.method, c.req.path)) return c.json({ error: 'forbidden' }, 403);
    c.set('actor', actor);
    c.header('Cache-Control', 'no-store');
    return next();
  });
  const api = new Hono<AppEnv>();
  for (const part of [resources, invitations, connections, hubs, deviceKeys, consent]) api.route('/', part);
  const client = (c: Context<AppEnv>): Client => ({ device: c.req.param('deviceId')!, actor: c.get('actor'), socket: null });
  api.get('/devices/:deviceId/state', async (c) =>
    reply(c, await sessionOf(c.env, c.req.param('deviceId')).state(client(c))),
  );
  api.post('/devices/:deviceId/commands', async (c) => {
    const asked = await body(c, CommandSchema);
    const actor = c.get('actor');
    const command = actor.kind === 'device_key' ? commandOfShot(actor.shot, asked) : asked;
    if (!command) return c.json({ error: 'shot_mismatch' }, 403);
    return reply(c, await sessionOf(c.env, c.req.param('deviceId')).command(client(c), command));
  });
  api.post('/devices/:deviceId/stop', async (c) =>
    reply(c, await sessionOf(c.env, c.req.param('deviceId')).command(client(c), { mode: 'stop' })),
  );
  const upgrade = async (c: Context<AppEnv>) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'websocket_required' }, 426);
    const headers = new Headers({ Upgrade: 'websocket', 'x-session-client': JSON.stringify({ ...client(c), page: new URL(c.req.url).origin }) });
    const offered = c.req.header('Sec-WebSocket-Protocol')?.split(',').map((p) => p.trim()) ?? [];
    // Never answer with the subprotocol that holds the token.
    if (offered.includes(SOCKET_PROTOCOL)) headers.set('Sec-WebSocket-Protocol', SOCKET_PROTOCOL);
    return sessionOf(c.env, c.req.param('deviceId')!).fetch('https://session.internal/', { headers });
  };
  api.get('/devices/:deviceId/live', upgrade);
  // For a phone or a computer that can have the hub on its cable, with its key. Any other per-device key was refused above.
  api.get('/devices/:deviceId/cable', (c) => (c.get('actor').kind === 'device_key' ? upgrade(c) : c.json({ error: 'forbidden' }, 403)));
  app.route('/api/v1', api);
  // The whole button in one address, for programs that can only call one, such as Apple's Shortcuts. Only a POST
  // counts: apps that show a preview of an address read it with GET.
  app.all('/b/:key', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'POST') return c.json({ error: 'post_required' }, 405, { Allow: 'POST' });
    const actor = await verifyDeviceKey(c.env.DB, c.req.param('key'));
    if (!actor) return c.json({ error: 'unauthorized' }, 401);
    if (actor.cable) return c.json({ error: 'forbidden' }, 403);
    const client = { device: actor.deviceId, actor, socket: null };
    return reply(c, await sessionOf(c.env, actor.deviceId).command(client, actor.shot ?? { mode: 'stop' }));
  });
  app.route('/', gateway);
  app.route('/', webhooks);
  app.route('/', oauth);
  app.route('/mcp', mcp(app));
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));
  app.get('/', page);
  app.get(AUTHORIZE, page);
  // Programs and hubs look for documents here, and the page of the app is not one.
  for (const path of ['/.well-known/*', '/oauth/*', '/1/*', '/2/*']) app.all(path, (c) => c.json({ error: 'not_found' }, 404));
  app.get('/g/*', page);
  for (const path of ['/privacy', '/terms']) app.get(path, (c) => (c.env.CONTACT ? page(c) : c.json({ error: 'not_found' }, 404)));
  app.get('*', (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.notFound()));
  return app;
}
export const app = createApp();
