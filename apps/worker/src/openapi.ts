import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from '@asteasolutions/zod-to-openapi';
import {
  CommandSchema,
  DeviceSchema,
  GrantSchema,
  InvitationSchema,
  MemberSchema,
  SpaceSchema,
} from '@concurrent/core';
import { z } from 'zod';
import {
  ConnectionInfo,
  ConnectionInput,
  DeviceInvitationInput,
  DeviceInput,
  DeviceUpdate,
  MemberInput,
  MemberUpdate,
  SpaceInput,
} from './contracts';
import { webhookRoutes } from './webhooks';

function document() {
  const r = new OpenAPIRegistry();
  for (const [name, description] of [
    ['ClerkBearer', 'Clerk session JWT'],
    ['GuestToken', 'Expiring invitation token'],
  ] as const)
    r.registerComponent('securitySchemes', name, {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description,
    });
  r.registerComponent('securitySchemes', 'LiveProtocol', {
    type: 'apiKey',
    in: 'header',
    name: 'Sec-WebSocket-Protocol',
    description: 'bearer.<token> on a WebSocket upgrade',
  });
  r.registerComponent('securitySchemes', 'LiveQuery', {
    type: 'apiKey',
    in: 'query',
    name: 'access_token',
    description: 'WebSocket upgrade only',
  });
  const space = r.register('Space', SpaceSchema);
  const device = r.register('Device', DeviceSchema);
  const member = r.register('Member', MemberSchema);
  const grant = r.register('Grant', GrantSchema);
  const invitation = r.register('Invitation', InvitationSchema);
  const cmd = r.register('Command', CommandSchema);
  const state = r.register(
    'State',
    z.object({
      type: z.literal('state'),
      simulated: z.literal(true),
      requestedLevel: z.int(),
      acknowledgedLevel: z.int(),
      lastAckAt: z.int().nullable(),
    }),
  );
  const error = {
    description: 'Request failed',
    content: { 'application/json': { schema: z.object({ error: z.string() }) } },
  };
  function route(
    method: RouteConfig['method'],
    path: string,
    summary: string,
    status: number,
    response?: z.ZodType,
    input?: z.ZodType,
    guest = false,
  ) {
    const params = Object.fromEntries(
      [...path.matchAll(/\{(\w+)\}/g)].map((m) => [m[1]!, z.string().min(1)]),
    );
    r.registerPath({
      method,
      path: '/api/v1' + path,
      summary,
      request: {
        params: z.object(params),
        body: input ? { required: true, content: { 'application/json': { schema: input } } } : undefined,
      },
      security: path.endsWith('/live')
        ? [{ ClerkBearer: [] }, { GuestToken: [] }, { LiveProtocol: [] }, { LiveQuery: [] }]
        : guest
          ? [{ ClerkBearer: [] }, { GuestToken: [] }]
          : [{ ClerkBearer: [] }],
      responses: {
        [status]: {
          description: summary,
          content: response ? { 'application/json': { schema: response } } : undefined,
        },
        default: error,
      },
    });
  }
  const spaces = '/spaces/{spaceId}';
  const devices = '/devices/{deviceId}';
  const members = spaces + '/members';
  const grants = devices + '/grants/{userId}';
  const actor = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('member'), id: z.string(), expires: z.int() }),
    z.object({ kind: z.literal('guest'), id: z.string(), expires: z.int(), space: z.string() }),
  ]);
  const inviteResult = z.object({ id: z.string(), token: z.string().optional() });
  route(
    'get',
    '/me',
    'Read actor and spaces',
    200,
    z.object({ actor, spaces: z.array(space) }),
    undefined,
    true,
  );
  route(
    'get',
    '/devices',
    'List devices visible across spaces',
    200,
    z.array(DeviceSchema.extend({ grant, owner: z.boolean(), online: z.boolean() })),
    undefined,
    true,
  );
  route('get', devices + '/members', 'List members in the device space', 200, z.array(member));
  route(
    'post',
    devices + '/invitations',
    'Issue a single-device invitation',
    201,
    inviteResult,
    DeviceInvitationInput,
  );
  route('get', spaces + '/connections', 'List connection metadata', 200, z.array(ConnectionInfo));
  route(
    'post',
    spaces + '/connections',
    'Store write-only connection credentials',
    201,
    ConnectionInfo,
    ConnectionInput,
  );
  route('delete', spaces + '/connections/{connectionId}', 'Delete a connection and its links', 204);
  route('get', '/spaces', 'List accessible spaces', 200, z.array(space), undefined, true);
  route('post', '/spaces', 'Create a space', 201, space, SpaceInput);
  route('get', spaces, 'Read space', 200, space, undefined, true);
  route('patch', spaces, 'Rename space', 200, space, SpaceInput);
  route('delete', spaces, 'Delete space', 204);
  route('get', spaces + '/devices', 'List visible devices', 200, z.array(device), undefined, true);
  route('post', spaces + '/devices', 'Register device', 201, device, DeviceInput);
  route('get', devices, 'Read device', 200, device, undefined, true);
  route('patch', devices, 'Rename device', 200, device, DeviceUpdate);
  route('delete', devices, 'Delete device', 204);
  route('get', members, 'List members', 200, z.array(member));
  route('post', members, 'Add member', 201, member, MemberInput);
  route('get', members + '/{userId}', 'Read member', 200, member);
  route('patch', members + '/{userId}', 'Set member display name', 200, member, MemberUpdate);
  route('delete', members + '/{userId}', 'Remove member and grants', 204);
  route('get', devices + '/grants', 'List grants', 200, z.array(z.object({ userId: z.string(), grant })));
  route('get', grants, 'Read grant', 200, grant);
  route('put', grants, 'Create or replace grant', 200, grant, grant);
  route('delete', grants, 'Delete grant', 204);
  route('post', spaces + '/invitations', 'Issue an invitation', 201, inviteResult, invitation);
  route('delete', spaces + '/invitations/{invitationId}', 'Revoke invitation', 204);
  route('post', '/invitations/{invitationId}/accept', 'Accept identified invitation', 204);
  const output = z.union([
    state,
    z.object({ type: z.literal('stop_requested'), simulated: z.literal(false) }),
  ]);
  route('post', devices + '/commands', 'Apply simulated command', 200, output, cmd, true);
  route('post', devices + '/stop', 'Stop device session', 200, output, undefined, true);
  route(
    'get',
    devices + '/live',
    'WebSocket upgrade. Token precedence: Authorization, bearer subprotocol, access_token query.',
    101,
    undefined,
    undefined,
    true,
  );
  for (const [path, summary, schema] of [
    [
      '/healthz',
      'Read release status',
      z.object({
        ok: z.literal(true),
        name: z.literal('concurrent'),
        version: z.string(),
        channel: z.string(),
      }),
    ],
    [
      '/openapi.json',
      'Read the OpenAPI document',
      z
        .object({ openapi: z.string(), info: z.object({}).passthrough(), paths: z.object({}).passthrough() })
        .passthrough(),
    ],
  ] as const) {
    r.registerPath({
      method: 'get',
      path,
      summary,
      responses: { 200: { description: summary, content: { 'application/json': { schema } } } },
    });
  }
  webhookRoutes(route);
  return new OpenApiGeneratorV31(r.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'ConCurrent API', version: 'v1' },
  });
}
let cached: ReturnType<typeof document> | undefined;
export const openapi = () => (cached ??= document());
