import './openapi-init';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { CommandSchema } from '@concurrent/core';
import { createVerifier } from './auth';
import { guestInvitation, type AppEnv } from './access';
import { body, resources } from './resources';
import { openapi } from './openapi';
import { channelOf } from './version';
import { mcp } from './mcp';
import { webhooks } from './webhooks';

export function createApp(fetcher: typeof fetch = fetch) {
  const app = new Hono<AppEnv>();
  const verify = createVerifier(fetcher);
  app.onError((error, c) =>
    error instanceof HTTPException
      ? c.json({ error: error.message }, error.status)
      : c.json({ error: 'internal_error' }, 500),
  );
  app.get('/healthz', (c) =>
    c.json({ ok: true, name: 'concurrent', version: c.env.VERSION, channel: channelOf(c.env.VERSION) }),
  );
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
          ? (protocols.find((p) => p.startsWith('bearer.'))?.slice(7) ?? c.req.query('access_token'))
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
  for (const action of ['commands', 'stop', 'live'] as const) {
    api.on(action === 'live' ? 'GET' : 'POST', '/devices/:deviceId/' + action, async (c) => {
      const device = c.req.param('deviceId')!;
      const command = action === 'commands' ? await body(c, CommandSchema) : { mode: 'stop' };
      const headers = new Headers({
        'x-session-client': JSON.stringify({ device, actor: c.get('actor'), socket: null }),
      });
      if (action === 'live') {
        if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket')
          return c.json({ error: 'websocket_required' }, 426);
        headers.set('Upgrade', 'websocket');
        const offered =
          c.req
            .header('Sec-WebSocket-Protocol')
            ?.split(',')
            .map((p) => p.trim()) ?? [];
        const selected = offered.includes('concurrent.v1')
          ? 'concurrent.v1'
          : offered.find((p) => p.startsWith('bearer.'));
        if (selected) headers.set('Sec-WebSocket-Protocol', selected);
      }
      const stub = c.env.SESSIONS.get(c.env.SESSIONS.idFromName(device));
      return stub.fetch('https://session.internal/', {
        method: action === 'live' ? 'GET' : 'POST',
        headers,
        body: action === 'live' ? undefined : JSON.stringify(command),
      });
    });
  }
  app.route('/api/v1', api);
  app.route('/', webhooks);
  app.route('/mcp', mcp(app));
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));
  app.get('*', (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.notFound()));
  return app;
}
export const app = createApp();
