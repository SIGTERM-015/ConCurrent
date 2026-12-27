import { Hono } from 'hono';
import { handleMcp, INSTRUCTIONS, TOOLS, type ToolResult } from '@concurrent/integrations';
import { ErrorBodySchema } from '@concurrent/core';
import type { AppEnv } from './access';
import { SCOPES, TOKEN_PREFIX } from './oauth';

// Every tool is a call to the REST API on the same Worker, made in process with the caller's own bearer token.
// Authentication, the grant check, clamping, the device session and the audit log are therefore the REST ones,
// with no second path to a device.
export function mcp(rest: Hono<AppEnv>) {
  const app = new Hono<AppEnv>();
  app.post('/', async (c) => {
    const origin = c.req.header('Origin');
    if (origin && origin !== new URL(c.req.url).origin)
      return c.json({ jsonrpc: '2.0', error: { code: -32600, message: 'Origin not allowed' } }, 403);
    const authorization = c.req.header('Authorization');
    const call = async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', authorization ?? '');
      if (init.body) headers.set('Content-Type', 'application/json');
      return rest.fetch(new Request(new URL('/api/v1' + path, c.req.url), { ...init, headers }), c.env);
    };
    const check = authorization ? await call('/spaces') : null;
    if (!authorization || !check || check.status === 401 || check.status === 403)
      return c.json({ jsonrpc: '2.0', error: { code: -32001, message: 'Unauthorized' } }, 401, {
        // An assistant starts here: it finds the authorization server, and what to ask for.
        'WWW-Authenticate': `Bearer ${authorization ? 'error="invalid_token", ' : ''}resource_metadata="${new URL(c.req.url).origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPES.join(' ')}"`,
      });
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    const reply = await handleMcp(
      { header: (name) => c.req.header(name), body },
      { name: 'concurrent', version: c.env.VERSION, instructions: INSTRUCTIONS },
      authorization.includes(' ' + TOKEN_PREFIX) ? TOOLS.filter(({ name }) => !MANAGES.has(name)) : TOOLS,
      (name, args) => runTool(call, name, args as Record<string, unknown>),
    );
    c.header('Cache-Control', 'no-store');
    return reply.body === undefined ? c.body(null, 202) : c.json(reply.body, reply.status as 200);
  });
  app.on(['GET', 'DELETE'], '/', (c) => c.body(null, 405, { Allow: 'POST' }));
  return app;
}

/** Tools about people, which an integration cannot use. */
const MANAGES = new Set(['list_members', 'set_grant']);
type Call = (path: string, init?: RequestInit) => Promise<Response>;
async function result(response: Response): Promise<ToolResult> {
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return { ok: true, data };
  const failure = ErrorBodySchema.safeParse(data);
  if (!failure.success) return { ok: false, error: 'http_' + response.status };
  const { error, detail } = failure.data;
  return { ok: false, error: detail ? `${error}: ${detail}` : error };
}
const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function runTool(call: Call, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const device = '/devices/' + encodeURIComponent(String(args.deviceId));
  switch (name) {
    case 'list_devices': {
      const spaces = await result(await call('/spaces'));
      if (!spaces.ok) return spaces;
      const devices: unknown[] = [];
      for (const space of spaces.data as { id: string }[]) {
        const list = await result(await call('/spaces/' + encodeURIComponent(space.id) + '/devices'));
        if (!list.ok) return list;
        devices.push(...(list.data as unknown[]));
      }
      return { ok: true, data: { devices } };
    }
    case 'get_device_state':
      return readState(await call(device + '/live', { headers: { Upgrade: 'websocket' } }));
    case 'send_command': {
      const { deviceId: _, ...command } = args;
      return result(await call(device + '/commands', post(command)));
    }
    case 'stop':
      return result(await call(device + '/stop', post()));
    case 'list_members': {
      const members = await result(await call('/spaces/' + encodeURIComponent(String(args.spaceId)) + '/members'));
      return members.ok ? { ok: true, data: { members: members.data } } : members;
    }
    case 'set_grant':
      return result(
        await call(device + '/grants/' + encodeURIComponent(String(args.userId)), {
          method: 'PUT',
          body: JSON.stringify(args.grant),
        }),
      );
    default:
      return { ok: false, error: 'unknown_tool' };
  }
}

// The live socket sends the current state as its first message, so a read opens it, takes that message and closes.
async function readState(response: Response): Promise<ToolResult> {
  const ws = response.webSocket;
  if (response.status !== 101 || !ws) return result(response);
  ws.accept();
  const data = await new Promise<string>((resolve, reject) => {
    ws.addEventListener('message', (e) => resolve(String(e.data)), { once: true });
    ws.addEventListener('close', () => reject(new Error('closed')), { once: true });
  }).finally(() => ws.close(1000, 'read'));
  const { type: _, ...state } = JSON.parse(data) as Record<string, unknown>;
  return { ok: true, data: state };
}
