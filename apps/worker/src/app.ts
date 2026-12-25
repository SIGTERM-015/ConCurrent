import './openapi-init';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { CommandSchema, type ConfigView } from '@concurrent/core';
import { clerkIssuer, createVerifier } from './auth';
import { guestInvitation, sessionOf, type AppEnv } from './access';
import type { Client } from './session';
import { body, reply } from './http';
import { resources } from './resources';
import { openapi } from './openapi';
import { channelOf } from './version';
import { mcp } from './mcp';
import { webhooks } from './webhooks';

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
  app.use('/api/v1/*', async (c, next) => {
    const protocols =
      c.req
        .header('Sec-WebSocket-Protocol')
        ?.split(',')
        .map((p) => p.trim()) ?? [];
    const live =
      c.req.method === 'GET' &&
      /^\/api\/v1\/devices\/[^/]+\/live$/.test(c.req.path) &&
      c.req.header('Upgrade')?.toLowerCase() === 'websocket';
    const authorization = c.req.header('Authorization');
    const token =
      authorization !== undefined
        ? authorization.match(/^Bearer ([^ ]+)$/i)?.[1]
        : live
          ? protocols.find((p) => p.startsWith('bearer.'))?.slice(7)
          : undefined;
    const actor = token && (await verify(token, c.env));
    if (!actor || (actor.kind === 'guest' && !(await guestInvitation(c.env.DB, actor))))
      return c.json({ error: 'unauthorized' }, 401);
    c.set('actor', actor);
    c.header('Cache-Control', 'no-store');
    return next();
  });
  const api = new Hono<AppEnv>();
  api.route('/', resources);
  const client = (c: Context<AppEnv>): Client => ({ device: c.req.param('deviceId')!, actor: c.get('actor'), socket: null });
  api.post('/devices/:deviceId/commands', async (c) => {
    const command = await body(c, CommandSchema);
    return reply(c, await sessionOf(c.env, c.req.param('deviceId')).command(client(c), command));
  });
  api.post('/devices/:deviceId/stop', async (c) =>
    reply(c, await sessionOf(c.env, c.req.param('deviceId')).command(client(c), { mode: 'stop' })),
  );
  api.get('/devices/:deviceId/live', async (c) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.json({ error: 'websocket_required' }, 426);
    const headers = new Headers({ Upgrade: 'websocket', 'x-session-client': JSON.stringify(client(c)) });
    const offered = c.req.header('Sec-WebSocket-Protocol')?.split(',').map((p) => p.trim()) ?? [];
    // Never answer with the subprotocol that holds the token.
    if (offered.includes('concurrent.v1')) headers.set('Sec-WebSocket-Protocol', 'concurrent.v1');
    return sessionOf(c.env, c.req.param('deviceId')).fetch('https://session.internal/', { headers });
  });
  app.route('/api/v1', api);
  app.route('/', webhooks);
  app.route('/mcp', mcp(app));
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));
  app.get('*', (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.notFound()));
  return app;
}
export const app = createApp();
