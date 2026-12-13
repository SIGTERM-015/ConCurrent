import {
  CommandSchema,
  DeviceSchema as CoreDeviceSchema,
  GrantSchema,
  GuestGrantSchema,
  InvitationSchema,
  MemberSchema,
  SpaceSchema,
  type Grant,
} from '@concurrent/core';
import { driverConfigSchema } from '@concurrent/drivers';
import { describe, expect, it, vi } from 'vitest';
import {
  ActorMeSchema,
  ConnectionSchema,
  CreateConnectionInputSchema,
  DemoClient,
  HttpClient,
  WorkerDeviceItemSchema,
  WorkerInvitationResponseSchema,
  WorkerMemberItemSchema,
  WorkerStateSchema,
  allowedModes,
  defaultModeFor,
  guestLink,
  normalizeDevice,
  normalizeState,
} from './client';

/**
 * Contract fixtures built from @concurrent/core and @concurrent/drivers schemas.
 * Any drift between the Worker's zod schemas and apps/web's HttpClient parsers fails these tests.
 */
describe('Worker API contract schemas', () => {
  const sampleSpace = SpaceSchema.parse({
    id: 'space-1',
    name: 'Casa',
    ownerId: 'user-owner',
  });

  const sampleDevice = CoreDeviceSchema.parse({
    id: 'dev-1',
    name: 'Banda',
    spaceId: sampleSpace.id,
    kind: 'pishock',
  });

  const sampleGrant: Grant = GrantSchema.parse({
    view: true,
    vibrate: true,
    sound: true,
    shock: false,
    maxIntensity: 60,
    maxDuration: 15,
    cooldown: 2,
    schedule: [{ day: 5, start: '20:00', end: '23:30' }],
    games: true,
    webhooks: false,
  });

  const sampleGuestGrant = GuestGrantSchema.parse({
    ...sampleGrant,
    expiresAt: '2026-12-14T22:00:00Z',
  });

  const sampleMember = MemberSchema.parse({
    spaceId: sampleSpace.id,
    userId: 'user-vera',
    name: 'Vera',
  });

  it('parses GET /api/v1/me payload', () => {
    const parsed = ActorMeSchema.parse({
      id: 'user-owner',
      kind: 'member',
      name: 'Inés',
      spaceId: sampleSpace.id,
    });
    expect(parsed).toEqual({
      id: 'user-owner',
      kind: 'member',
      name: 'Inés',
      spaceId: 'space-1',
    });
  });

  it('parses GET /api/v1/devices items for both invited member and owner', () => {
    const invited = WorkerDeviceItemSchema.parse({
      ...sampleDevice,
      grant: sampleGrant,
      owner: false,
      ownerName: 'Inés',
      online: true,
    });
    const normInvited = normalizeDevice(invited);
    expect(normInvited.isOwner).toBe(false);
    expect(normInvited.cap).toBe(60);
    expect(normInvited.spaceId).toBe('space-1');
    expect(normInvited.online).toBe(true);

    const owned = WorkerDeviceItemSchema.parse({
      ...sampleDevice,
      id: 'dev-owner',
      kind: 'openshock',
      grant: sampleGrant,
      owner: true,
      online: true,
    });
    const normOwned = normalizeDevice(owned);
    expect(normOwned.isOwner).toBe(true);
    expect(normOwned.cap).toBe(100);
    expect(normOwned.grant.shock).toBe(true);
    expect(normOwned.grant.games).toBe(true);
  });

  it('parses GET /api/v1/devices/:id/members built from Core MemberSchema + GrantSchema', () => {
    const raw = WorkerMemberItemSchema.parse({
      ...sampleMember,
      grant: sampleGrant,
    });
    expect(raw.userId).toBe('user-vera');
    expect(raw.grant?.maxIntensity).toBe(60);
  });

  it('validates guest invitation payload against Core InvitationSchema and response schema', () => {
    const body = InvitationSchema.parse({
      kind: 'guest',
      grant: sampleGuestGrant,
      devices: [sampleDevice.id],
    });
    expect(body.kind).toBe('guest');
    const resp = WorkerInvitationResponseSchema.parse({
      id: 'inv-1',
      token: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
    });
    expect(guestLink(resp.token!, 'https://concurrent.example')).toBe(
      'https://concurrent.example/g/eyJhbGciOiJIUzI1NiJ9.payload.sig',
    );
  });

  it('parses Worker DeviceSession State frames (epoch ms lastAckAt)', () => {
    const raw = WorkerStateSchema.parse({
      type: 'state',
      simulated: true,
      requestedLevel: 42,
      acknowledgedLevel: 42,
      lastAckAt: 1797192900000,
    });
    expect(normalizeState(raw)).toEqual({
      requested: 42,
      acknowledged: 42,
      ackAt: '2026-12-13T20:15:00.000Z',
      connected: true,
      simulated: true,
    });
  });

  it('parses Connection payloads without secret fields and validates write-only driver configs', () => {
    const conn = ConnectionSchema.parse({
      id: 'conn-1',
      kind: 'pishock',
      label: 'Hub casa',
      createdAt: '2026-12-13T10:00:00Z',
      deviceIds: ['dev-1'],
    });
    expect(conn).toEqual({
      id: 'conn-1',
      kind: 'pishock',
      label: 'Hub casa',
      createdAt: '2026-12-13T10:00:00Z',
      deviceIds: ['dev-1'],
    });

    const pishockCfg = driverConfigSchema.parse({
      kind: 'pishock',
      username: 'alice',
      apiKey: 'secret-key',
      shareCode: 'SHARE123',
    });
    const createdPi = CreateConnectionInputSchema.parse({
      kind: 'pishock',
      label: 'PiShock',
      config: pishockCfg,
    });
    expect(createdPi.kind).toBe('pishock');

    const openshockCfg = driverConfigSchema.parse({
      kind: 'openshock',
      apiToken: 'os-token-1',
      shockerId: '11111111-2222-4333-8444-555555555555',
    });
    const createdOs = CreateConnectionInputSchema.parse({
      kind: 'openshock',
      label: 'OpenShock',
      config: openshockCfg,
    });
    expect(createdOs.kind).toBe('openshock');
  });

  it('never picks shock as the default mode', () => {
    expect(defaultModeFor(sampleGrant, true)).toBe('vibrate');
    expect(defaultModeFor({ ...sampleGrant, vibrate: false, sound: true, shock: true }, false)).toBe('sound');
    expect(defaultModeFor({ ...sampleGrant, vibrate: false, sound: false, shock: true }, false)).toBe(null);
    expect(allowedModes({ ...sampleGrant, vibrate: false, sound: false, shock: true }, false)).toEqual(['shock']);
  });
});

describe('HttpClient routes and wire format', () => {
  it('hits the exact Worker routes with bearer auth and validates responses', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    const responses = new Map<string, { status: number; body?: unknown }>([
      ['GET /api/v1/me', { status: 200, body: { id: 'u1', kind: 'member', name: 'Inés', spaceId: 'sp1' } }],
      [
        'GET /api/v1/devices',
        {
          status: 200,
          body: [
            {
              id: 'd1',
              name: 'Collar',
              kind: 'openshock',
              spaceId: 'sp1',
              grant: {
                view: true,
                vibrate: true,
                sound: true,
                shock: true,
                maxIntensity: 100,
                maxDuration: 60,
                cooldown: 0,
                games: true,
                webhooks: true,
              },
              owner: true,
              online: true,
            },
          ],
        },
      ],
      [
        'GET /api/v1/devices/d1/members',
        {
          status: 200,
          body: [{ userId: 'u2', spaceId: 'sp1', name: 'Vera', grant: { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 40, maxDuration: 10, cooldown: 1, games: true, webhooks: false } }],
        },
      ],
      [
        'PUT /api/v1/devices/d1/grants/u2',
        {
          status: 200,
          body: { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 50, maxDuration: 15, cooldown: 2, games: true, webhooks: false },
        },
      ],
      [
        'POST /api/v1/devices/d1/invitations',
        { status: 201, body: { id: 'inv-9', token: 'tok_1234567890' } },
      ],
      [
        'POST /api/v1/devices/d1/commands',
        { status: 200, body: { type: 'state', simulated: true, requestedLevel: 30, acknowledgedLevel: 30, lastAckAt: 1797192900000 } },
      ],
      [
        'POST /api/v1/devices/d1/stop',
        { status: 200, body: { type: 'state', simulated: true, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: 1797192901000 } },
      ],
      [
        'GET /api/v1/spaces/sp1/connections',
        { status: 200, body: [{ id: 'c1', kind: 'openshock', label: 'Hub', createdAt: '2026-12-13T10:00:00Z', deviceIds: ['d1'] }] },
      ],
      [
        'POST /api/v1/spaces/sp1/connections',
        { status: 201, body: { id: 'c2', kind: 'pishock', label: 'Nuevo', createdAt: '2026-12-13T11:00:00Z', deviceIds: [] } },
      ],
      ['DELETE /api/v1/spaces/sp1/connections/c2', { status: 204 }],
    ]);

    const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, auth: headers.get('authorization'), body });
      const spec = responses.get(`${method} ${url}`);
      if (!spec) throw new Error(`Unexpected request: ${method} ${url}`);
      if (spec.status === 204) return new Response(null, { status: 204 });
      return new Response(JSON.stringify(spec.body), {
        status: spec.status,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = new HttpClient(async () => 'jwt-abc', '/api/v1', fakeFetch);

    expect((await client.me()).id).toBe('u1');
    const devices = await client.devices();
    expect(devices[0]?.isOwner).toBe(true);
    expect(devices[0]?.cap).toBe(100);

    const members = await client.members('d1');
    expect(members[0]?.id).toBe('u2');
    expect(members[0]?.grant.maxIntensity).toBe(40);

    const updated = await client.updateGrant('d1', 'u2', {
      view: true,
      vibrate: true,
      sound: true,
      shock: false,
      maxIntensity: 50,
      maxDuration: 15,
      cooldown: 2,
      games: true,
      webhooks: false,
    });
    expect(updated.maxIntensity).toBe(50);

    const inv = await client.inviteGuest('d1', {
      name: 'Leo',
      grant: {
        view: true,
        vibrate: false,
        sound: false,
        shock: false,
        maxIntensity: 0,
        maxDuration: 10,
        cooldown: 0,
        games: false,
        webhooks: false,
        expiresAt: '2026-12-14T22:00:00Z',
      },
      expiresAt: '2026-12-14T22:00:00Z',
    });
    expect(inv.url).toContain('/g/tok_1234567890');
    const inviteCall = calls.find((c) => c.url === '/api/v1/devices/d1/invitations');
    expect(inviteCall?.body).toEqual({
      kind: 'guest',
      grant: expect.objectContaining({ expiresAt: '2026-12-14T22:00:00Z', vibrate: false, shock: false }),
      devices: ['d1'],
    });
    expect(InvitationSchema.options[1].partial({ devices: true }).safeParse(inviteCall?.body).success).toBe(true);

    const cmdFrame = await client.sendCommand('d1', CommandSchema.parse({ mode: 'vibrate', intensity: 30, durationMs: 1000 }));
    expect(cmdFrame.acknowledged).toBe(30);

    const stopFrame = await client.stop('d1');
    expect(stopFrame.acknowledged).toBe(0);

    const conns = await client.connections('sp1');
    expect(conns).toHaveLength(1);

    const created = await client.createConnection('sp1', {
      kind: 'pishock',
      label: 'Nuevo',
      config: { kind: 'pishock', username: 'alice', apiKey: 'top-secret-key', shareCode: 'SHARE-99' },
    });
    expect(created.id).toBe('c2');
    expect(JSON.stringify(created)).not.toContain('top-secret-key');
    expect(JSON.stringify(created)).not.toContain('SHARE-99');

    await client.deleteConnection('sp1', 'c2');
    expect(calls.every((c) => c.auth === 'Bearer jwt-abc')).toBe(true);
  });
});

describe('DemoClient write-only connections', () => {
  it('stores PiShock and OpenShock connections without ever returning secrets', async () => {
    const demo = new DemoClient(5);
    const created = await demo.createConnection('espacio-propio', {
      kind: 'pishock',
      label: 'Prueba',
      config: {
        kind: 'pishock',
        username: 'secret-user',
        apiKey: 'secret-api-key-999',
        shareCode: 'SECRET-SHARE',
      },
    });
    const list = await demo.connections('espacio-propio');
    const serialized = JSON.stringify({ created, list });
    expect(serialized).not.toContain('secret-api-key-999');
    expect(serialized).not.toContain('SECRET-SHARE');
    expect(serialized).not.toContain('secret-user');
    await demo.deleteConnection('espacio-propio', created.id);
    expect((await demo.connections('espacio-propio')).some((c) => c.id === created.id)).toBe(false);
  });
});

describe('linkDevice', () => {
  it('PATCHes exactly connectionId and remoteId, which the Worker contract accepts', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new HttpClient(
      async () => 't',
      '/api/v1',
      (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      }) as unknown as typeof fetch,
    );
    await client.linkDevice('d1', { connectionId: 'c1', remoteId: ' ABC123 ' });
    expect(calls[0]!.url).toBe('/api/v1/devices/d1');
    expect(calls[0]!.init.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ connectionId: 'c1', remoteId: 'ABC123' });
  });

  it('demo client marks the connection as linked and refuses another provider', async () => {
    const demo = new DemoClient();
    const own = (await demo.devices()).find((d) => d.spaceId === 'espacio-propio')!;
    const other = own.kind === 'pishock' ? 'openshock' : 'pishock';
    const mk = (kind: 'pishock' | 'openshock') =>
      demo.createConnection('espacio-propio', {
        kind,
        label: kind,
        config:
          kind === 'pishock'
            ? { kind, username: 'u', apiKey: 'k', shareCode: 's' }
            : { kind, apiToken: 't', shockerId: '11111111-1111-4111-8111-111111111111' },
      });
    const same = await mk(own.kind);
    const wrong = await mk(other);
    await demo.linkDevice(own.id, { connectionId: same.id, remoteId: 'CODE' });
    const list = await demo.connections('espacio-propio');
    expect(list.find((c) => c.id === same.id)!.deviceIds).toEqual([own.id]);
    await expect(demo.linkDevice(own.id, { connectionId: wrong.id, remoteId: 'CODE' })).rejects.toThrow();
  });
});
