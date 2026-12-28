import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from '@asteasolutions/zod-to-openapi';
import {
  CommandSchema,
  ConfigViewSchema,
  ConnectionInputSchema,
  ConnectionViewSchema,
  ConsentAnswerSchema,
  ConsentInputSchema,
  ConsentViewSchema,
  IntegrationViewSchema,
  DeviceKeyCreatedSchema,
  DeviceKeyInputSchema,
  DeviceKeyViewSchema,
  PushKeyViewSchema,
  PushSubscriptionSchema,
  ToldAnswerSchema,
  DeviceLinkSchema,
  DeviceMemberViewSchema,
  DeviceViewSchema,
  ErrorBodySchema,
  InvitationAcceptedSchema,
  InvitationPreviewSchema,
  InvitationViewSchema,
  MeViewSchema,
  ShockerOptionSchema,
  StateFrameSchema,
  DeviceSchema,
  GrantSchema,
  HistoryViewSchema,
  InvitationSchema,
  MemberSchema,
  SpaceSchema,
} from '@concurrent/core';
import { z } from 'zod';
import {
  DeviceInvitationInput,
  DeviceInput,
  DeviceUpdate,
  MemberInput,
  MemberUpdate,
  SpaceInput,
} from './contracts';
import { allowedForIntegration, AUTHORIZE, SCOPES } from './oauth';
import { webhookRoutes } from './webhooks';

function document() {
  const r = new OpenAPIRegistry();
  for (const [name, description, bearerFormat] of [
    ['ClerkBearer', 'Clerk session JWT', 'JWT'],
    ['GuestToken', 'cg_ and the code of an API key or a public link. Make a key in the app, under Access, Advanced, API', 'opaque'],
    ['DeviceKey', 'Per-device key (ck_...) scoped to reading state, stopping, revoking itself, and optionally sending one fixed shot on one device. One made for a notification also reads the device, pauses it and takes it off. One made for a cable also puts it on, and takes the orders for the hub', 'opaque'],
  ] as const)
    r.registerComponent('securitySchemes', name, {
      type: 'http',
      scheme: 'bearer',
      bearerFormat,
      description,
    });
  r.registerComponent('securitySchemes', 'OAuth', {
    type: 'oauth2',
    description: 'A program that a person authorised. PKCE with S256 is required. The addresses are also in /.well-known/oauth-authorization-server',
    flows: {
      authorizationCode: {
        authorizationUrl: AUTHORIZE,
        tokenUrl: '/oauth/token',
        refreshUrl: '/oauth/token',
        scopes: { view: 'See the devices and stop them. Every other scope brings it', vibrate: 'Send vibration', sound: 'Send sound', shock: 'Send shocks' } satisfies Record<(typeof SCOPES)[number], string>,
      },
    },
  });
  r.registerComponent('securitySchemes', 'LiveProtocol', {
    type: 'apiKey',
    in: 'header',
    name: 'Sec-WebSocket-Protocol',
    description: 'bearer.<token> on a WebSocket upgrade',
  });
  const space = r.register('Space', SpaceSchema);
  const device = r.register('Device', DeviceSchema);
  const member = r.register('Member', MemberSchema);
  const grant = r.register('Grant', GrantSchema);
  const invitation = r.register('Invitation', InvitationSchema);
  const cmd = r.register('Command', CommandSchema);
  const state = r.register('State', StateFrameSchema);
  const view = r.register('DeviceView', DeviceViewSchema);
  const error = {
    description: 'Request failed',
    content: { 'application/json': { schema: ErrorBodySchema } },
  };
  function route(
    method: RouteConfig['method'],
    path: string,
    summary: string,
    status: number,
    response?: z.ZodType,
    input?: z.ZodType,
    guest = false,
    deviceKey = false,
  ) {
    const params = Object.fromEntries(
      [...path.matchAll(/\{(\w+)\}/g)].map((m) => [m[1]!, z.string().min(1)]),
    );
    const security: Array<Record<string, string[]>> = /\/(?:keys\/self|cable)$/.test(path) ? [] : [{ ClerkBearer: [] }];
    if (guest) security.push({ GuestToken: [] });
    if (path.endsWith('/live')) security.push({ LiveProtocol: [] });
    if (deviceKey) security.push({ DeviceKey: [] });
    if (allowedForIntegration(method.toUpperCase(), '/api/v1' + path)) security.push({ OAuth: [] });
    r.registerPath({
      method,
      path: '/api/v1' + path,
      summary,
      request: {
        params: z.object(params),
        query: path.endsWith('/history') ? z.object({ before: z.int().positive().optional() }) : undefined,
        body: input ? { required: true, content: { 'application/json': { schema: input } } } : undefined,
      },
      security,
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
  const invitationView = r.register('InvitationView', InvitationViewSchema);
  route(
    'get',
    '/me',
    'Read actor and spaces',
    200,
    MeViewSchema,
    undefined,
    true,
  );
  route('delete', '/me', 'Delete everything about you: your spaces and devices, and your place in those of others', 204);
  route(
    'get',
    '/devices',
    'List devices visible across spaces',
    200,
    z.array(view),
    undefined,
    true,
  );
  route('get', devices + '/members', 'List people and webhooks with their grant on this device', 200, z.array(DeviceMemberViewSchema));
  route(
    'post',
    devices + '/invitations',
    'Issue a single-device invitation',
    201,
    invitationView,
    DeviceInvitationInput,
  );
  route('get', devices + '/invitations', 'List the invitations that can still be used', 200, z.array(invitationView));
  route('get', spaces + '/connections', 'List connection metadata', 200, z.array(ConnectionViewSchema));
  route(
    'post',
    spaces + '/connections',
    'Store write-only connection credentials',
    201,
    ConnectionViewSchema,
    ConnectionInputSchema,
  );
  route('delete', spaces + '/connections/{connectionId}', 'Delete a connection and its links', 204);
  route(
    'get',
    spaces + '/connections/{connectionId}/shockers',
    'List the shockers the account can use',
    200,
    z.array(ShockerOptionSchema),
  );
  route('put', devices + '/link', 'Link a device to a provider account', 200, view, DeviceLinkSchema);
  route('delete', devices + '/link', 'Unlink a device, back to the simulator', 200, view);
  route('get', '/spaces', 'List accessible spaces', 200, z.array(space), undefined, true);
  route('post', '/spaces', 'Create a space', 201, space, SpaceInput);
  route('get', spaces, 'Read space', 200, space, undefined, true);
  route('patch', spaces, 'Rename space', 200, space, SpaceInput);
  route('delete', spaces, 'Delete space', 204);
  route('get', spaces + '/devices', 'List visible devices', 200, z.array(device), undefined, true);
  route('post', spaces + '/devices', 'Register device', 201, view, DeviceInput);
  route('get', devices, 'Read device', 200, view, undefined, true, true);
  route('patch', devices, 'Change a device: its name, whether it is worn, its pause, and the vibration before the shocks of the others', 200, view, DeviceUpdate, false, true);
  route('delete', devices, 'Delete device', 204);
  route('get', devices + '/history', 'Read what reached a device in the last 30 days, newest first. Owner only', 200, HistoryViewSchema);
  route('get', members, 'List members', 200, z.array(member));
  route('post', members, 'Add member', 201, member, MemberInput);
  route('get', members + '/{userId}', 'Read member', 200, member);
  route('patch', members + '/{userId}', 'Set member display name', 200, member, MemberUpdate);
  route('delete', members + '/{userId}', 'Remove member and grants', 204);
  route('get', devices + '/grants', 'List grants', 200, z.array(z.object({ userId: z.string(), grant })));
  route('get', grants, 'Read grant', 200, grant);
  route('put', grants, 'Create or replace grant', 200, grant, grant);
  route('delete', grants, 'Delete grant', 204);
  route('post', spaces + '/invitations', 'Issue an invitation', 201, invitationView, invitation);
  route('delete', spaces + '/invitations/{invitationId}', 'Revoke invitation', 204);
  route('put', spaces + '/invitations/{invitationId}/grant', 'Change what an invitation allows', 200, invitationView, grant);
  route('post', '/invitations/{invitationId}/accept', 'Accept a member invitation', 200, InvitationAcceptedSchema);
  route('get', devices + '/state', 'Read current device state', 200, state, undefined, true, true);
  route('post', devices + '/commands', 'Send a command to the device', 200, state, cmd, true, true);
  route('post', devices + '/stop', 'Stop the device and everyone using it', 200, state, undefined, true, true);
  route('get', devices + '/integrations', 'List the integrations on a device: all of them for its owner, their own for anyone else', 200, z.array(IntegrationViewSchema));
  route('put', devices + '/integrations/{integrationId}/grant', 'Change what an integration may do on this device', 200, IntegrationViewSchema, grant);
  route('delete', devices + '/integrations/{integrationId}', 'Revoke an integration', 204);
  route('get', '/oauth/request', 'Read what an integration asks for, with the query of the authorization endpoint', 200, ConsentViewSchema);
  route('post', '/oauth/request', 'Authorise an integration, with the query of the authorization endpoint', 200, ConsentAnswerSchema, ConsentInputSchema);
  route('get', devices + '/keys', 'List per-device keys', 200, z.array(DeviceKeyViewSchema));
  route('post', devices + '/keys', 'Create a per-device key, returns its secret once', 201, DeviceKeyCreatedSchema, DeviceKeyInputSchema);
  route('put', devices + '/told/{userId}', 'Tell this person when you put the device on', 204);
  route('delete', devices + '/told/{userId}', 'Stop telling this person', 204);
  route('put', devices + '/told', 'Say whether you want to be told when the owner puts the device on', 204, undefined, ToldAnswerSchema);
  route('put', '/push', 'Take notifications in this browser', 204, undefined, PushSubscriptionSchema);
  route('delete', '/push', 'Stop taking notifications in this browser', 204, undefined, PushSubscriptionSchema.pick({ endpoint: true }));
  route('get', '/push-key', 'Read the public key a browser needs to take pushes from this server', 200, PushKeyViewSchema);
  route('delete', devices + '/keys/{keyId}', 'Revoke a per-device key', 204);
  route('delete', devices + '/keys/self', 'Revoke the per-device key that asks', 204, undefined, undefined, false, true);
  route(
    'get',
    devices + '/live',
    'WebSocket upgrade. The token goes in Authorization or in the bearer subprotocol.',
    101,
    undefined,
    undefined,
    true,
  );
  route('get', devices + '/cable', 'WebSocket upgrade for the phone that has the hub on its cable, with its key. It takes the orders for the hub and answers each', 101, undefined, undefined, false, true);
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
    ['/config', 'Read the public settings of the web client', ConfigViewSchema],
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
  r.registerPath({
    method: 'get',
    path: '/api/v1/invitations/{invitationId}',
    summary: 'Read what an invitation offers, without signing in',
    request: { params: z.object({ invitationId: z.string().min(1) }) },
    responses: {
      200: { description: 'The invitation', content: { 'application/json': { schema: InvitationPreviewSchema } } },
      default: error,
    },
  });
  r.registerPath({
    method: 'post',
    path: '/b/{key}',
    summary: 'Press the button of a per-device key: its fixed shot, or a stop when it has none',
    request: { params: z.object({ key: z.string().min(1) }) },
    responses: {
      200: { description: 'What the device does now', content: { 'application/json': { schema: state } } },
      default: error,
    },
  });
  const oauthError = { description: 'Request failed', content: { 'application/json': { schema: z.object({ error: z.string(), error_description: z.string() }) } } };
  const secret = { client_id: z.string().optional(), client_secret: z.string().optional() };
  for (const [path, summary, status, type, input, output] of [
    [
      '/oauth/register',
      'Register an integration (RFC 7591)',
      201,
      'application/json',
      z.object({ client_name: z.string().optional(), redirect_uris: z.array(z.string()).min(1).max(20), token_endpoint_auth_method: z.enum(['none', 'client_secret_basic', 'client_secret_post']).optional() }),
      z.object({ client_id: z.string(), client_secret: z.string().optional(), client_name: z.string(), redirect_uris: z.array(z.string()) }).passthrough(),
    ],
    [
      '/oauth/token',
      'Exchange a code or a refresh token for new tokens',
      200,
      'application/x-www-form-urlencoded',
      z.object({ grant_type: z.enum(['authorization_code', 'refresh_token']), code: z.string().optional(), code_verifier: z.string().optional(), redirect_uri: z.string().optional(), refresh_token: z.string().optional(), resource: z.string().optional(), ...secret }),
      z.object({ access_token: z.string(), token_type: z.literal('Bearer'), expires_in: z.int(), refresh_token: z.string(), scope: z.string() }),
    ],
    ['/oauth/revoke', 'Revoke a token (RFC 7009)', 200, 'application/x-www-form-urlencoded', z.object({ token: z.string(), ...secret }), undefined],
  ] as const)
    r.registerPath({
      method: 'post',
      path,
      summary,
      request: { body: { required: true, content: { [type]: { schema: input } } } },
      responses: { [status]: { description: summary, content: output && { 'application/json': { schema: output } } }, default: oauthError },
    });
  webhookRoutes(route);
  return new OpenApiGeneratorV31(r.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'ConCurrent API', version: 'v1' },
  });
}
let cached: ReturnType<typeof document> | undefined;
export const openapi = () => (cached ??= document());
