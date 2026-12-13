// The only module that talks to a server. Screens see `ApiClient` and nothing else.
// `HttpClient` speaks to the Worker at /api/v1. `DemoClient` simulates it in memory so the app runs standalone.
import {
  CommandSchema,
  DeviceSchema as CoreDeviceSchema,
  GrantSchema,
  type Command,
  type Grant,
} from '@concurrent/core';
import { driverConfigSchema, type DriverConfigInput } from '@concurrent/drivers';
import { z } from 'zod';

export type { Command, DriverConfigInput, Grant };

export const ModeSchema = z.enum(['vibrate', 'sound', 'shock']);
export type Mode = z.infer<typeof ModeSchema>;

export const ActorMeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['member', 'guest']),
  name: z.string().min(1).optional(),
  spaceId: z.string().min(1).optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type ActorMe = z.infer<typeof ActorMeSchema>;

/** Worker payload for GET /api/v1/devices. */
export const WorkerDeviceItemSchema = CoreDeviceSchema.extend({
  grant: GrantSchema,
  owner: z.union([
    z.boolean(),
    z.object({ id: z.string().min(1), name: z.string().min(1) }),
  ]),
  ownerName: z.string().min(1).optional(),
  online: z.boolean().optional(),
  start: z.int().min(0).max(100).optional(),
  agreement: z.string().optional(),
});
export type WorkerDeviceItem = z.infer<typeof WorkerDeviceItemSchema>;

/** Normalized device view used by the web screens. */
export type Device = {
  id: string;
  name: string;
  kind: 'pishock' | 'openshock';
  spaceId: string;
  grant: Grant;
  /** True when the signed-in actor owns this device's space (no cap, full modes). */
  isOwner: boolean;
  /** Display name of the person wearing / owning the device. */
  ownerName: string;
  online: boolean;
  /** Cap for invited members (grant.maxIntensity), or 100 for the owner. */
  cap: number;
  /** Starting level when holding the print. */
  start: number;
  agreement?: string;
};

/** Worker payload for GET /api/v1/devices/:id/members. */
export const WorkerMemberItemSchema = z.object({
  id: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  spaceId: z.string().min(1).optional(),
  name: z.string().min(1).nullable().optional(),
  kind: z.enum(['owner', 'member', 'guest']).optional(),
  owner: z.boolean().optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  grant: GrantSchema.optional(),
});
export type WorkerMemberItem = z.infer<typeof WorkerMemberItemSchema>;

export type Member = {
  id: string;
  name: string;
  kind: 'owner' | 'member' | 'guest';
  expiresAt?: string;
  grant: Grant;
};

/** Worker payload for POST /api/v1/devices/:id/invitations (and /spaces/:spaceId/invitations). */
export const WorkerInvitationResponseSchema = z.object({
  id: z.string().min(1).optional(),
  token: z.string().min(1).optional(),
  url: z.string().min(1).optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type WorkerInvitationResponse = z.infer<typeof WorkerInvitationResponseSchema>;

export type Invitation = {
  id?: string;
  token?: string;
  url: string;
  expiresAt: string;
};

/** Worker payload for GET/POST /api/v1/spaces/:spaceId/connections. Never contains secrets. */
export const ConnectionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['pishock', 'openshock']),
  label: z.string().min(1),
  createdAt: z.union([z.string(), z.number()]).optional(),
  deviceIds: z.array(z.string()).default([]),
});
export type Connection = z.infer<typeof ConnectionSchema>;

export const CreateConnectionInputSchema = z.object({
  kind: z.enum(['pishock', 'openshock']),
  label: z.string().trim().min(1).max(128),
  config: driverConfigSchema,
});
export const DeviceLinkInputSchema = z.strictObject({
  connectionId: z.string().min(1),
  remoteId: z.string().trim().min(1).max(1024),
});
export type DeviceLinkInput = z.infer<typeof DeviceLinkInputSchema>;

export type CreateConnectionInput = {
  kind: 'pishock' | 'openshock';
  label: string;
  config: DriverConfigInput;
};

/**
 * Worker live state frame from DeviceSession (and POST /commands, POST /stop).
 * Accepts both the Worker's `{type:'state', requestedLevel, acknowledgedLevel, lastAckAt}`
 * (with `simulated` boolean or optional) and epoch-ms or ISO timestamps.
 */
export const WorkerStateSchema = z.object({
  type: z.literal('state').optional(),
  simulated: z.boolean().optional(),
  requestedLevel: z.int().min(0).max(100),
  acknowledgedLevel: z.int().min(0).max(100),
  lastAckAt: z.union([z.int(), z.string()]).nullable(),
});
export type WorkerState = z.infer<typeof WorkerStateSchema>;

/** Frame normalized for ControlSession. */
export type Frame = {
  requested: number;
  acknowledged: number;
  ackAt: string | null;
  connected: boolean;
  simulated?: boolean;
};

export type ClientMessage =
  | { type: 'hold'; level: number; mode?: Mode }
  | { type: 'release' };

export type LiveHandlers = { onFrame(frame: Frame): void; onClose(): void };
export interface LiveLink {
  send(message: ClientMessage): void;
  close(): void;
}

export const FULL_OWNER_GRANT: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 100,
  maxDuration: 60,
  cooldown: 0,
  games: true,
  webhooks: true,
};

export const EMPTY_MEMBER_GRANT: Grant = {
  view: true,
  vibrate: false,
  sound: false,
  shock: false,
  maxIntensity: 0,
  maxDuration: 10,
  cooldown: 0,
  games: false,
  webhooks: false,
};

export function allowedModes(grant: Grant, isOwner: boolean): Mode[] {
  if (isOwner) return ['vibrate', 'sound', 'shock'];
  const modes: Mode[] = [];
  if (grant.vibrate) modes.push('vibrate');
  if (grant.sound) modes.push('sound');
  if (grant.shock) modes.push('shock');
  return modes;
}

/**
 * Default mode for a device when opening a session.
 * Electro (shock) is never the default: prefer vibrate, then sound, and only fall back to null
 * if neither is allowed (the user must deliberately pick Electro each session).
 */
export function defaultModeFor(grant: Grant, isOwner: boolean): Mode | null {
  if (isOwner || grant.vibrate) return 'vibrate';
  if (grant.sound) return 'sound';
  return null;
}

export function normalizeState(raw: WorkerState): Frame {
  const ackAt =
    raw.lastAckAt === null
      ? null
      : typeof raw.lastAckAt === 'number'
        ? new Date(raw.lastAckAt).toISOString()
        : raw.lastAckAt;
  return {
    requested: raw.requestedLevel,
    acknowledged: raw.acknowledgedLevel,
    ackAt,
    connected: true,
    simulated: raw.simulated,
  };
}

export function normalizeDevice(raw: WorkerDeviceItem): Device {
  const isOwner = typeof raw.owner === 'boolean' ? raw.owner : false;
  const ownerName =
    typeof raw.owner === 'object'
      ? raw.owner.name
      : raw.ownerName ?? (isOwner ? 'Tú' : raw.name);
  const cap = isOwner ? 100 : raw.grant.maxIntensity;
  const defaultStart = isOwner ? 20 : Math.min(20, cap);
  const start = raw.start !== undefined ? Math.min(raw.start, cap) : defaultStart;
  return {
    id: raw.id,
    name: raw.name,
    kind: raw.kind,
    spaceId: raw.spaceId,
    grant: isOwner ? FULL_OWNER_GRANT : raw.grant,
    isOwner,
    ownerName,
    online: raw.online ?? true,
    cap,
    start,
    agreement: raw.agreement,
  };
}

export function normalizeMember(raw: WorkerMemberItem): Member {
  const id = raw.id ?? raw.userId ?? 'unknown';
  const kind: Member['kind'] = raw.kind ?? (raw.owner ? 'owner' : raw.expiresAt ? 'guest' : 'member');
  const grant = raw.grant ?? (kind === 'owner' ? FULL_OWNER_GRANT : EMPTY_MEMBER_GRANT);
  return {
    id,
    name: raw.name ?? id,
    kind,
    expiresAt: raw.expiresAt ?? grant.expiresAt,
    grant,
  };
}

export function guestLink(token: string, origin = typeof location !== 'undefined' ? location.origin : ''): string {
  return `${origin}/g/${token}`;
}

export interface ApiClient {
  readonly kind: 'http' | 'demo';
  me(): Promise<ActorMe>;
  devices(): Promise<Device[]>;
  members(deviceId: string): Promise<Member[]>;
  updateGrant(deviceId: string, memberId: string, grant: Grant): Promise<Grant>;
  inviteGuest(deviceId: string, input: { name: string; grant: Grant; expiresAt: string }): Promise<Invitation>;
  sendCommand(deviceId: string, command: Command): Promise<Frame>;
  connections(spaceId: string): Promise<Connection[]>;
  createConnection(spaceId: string, input: CreateConnectionInput): Promise<Connection>;
  deleteConnection(spaceId: string, connectionId: string): Promise<void>;
  /** Links a device to a stored connection. `remoteId` is a PiShock share code or an OpenShock shocker UUID. */
  linkDevice(deviceId: string, link: DeviceLinkInput): Promise<void>;
  /** Emergency stop. Goes over plain HTTP so it works even when the live socket is down. */
  stop(deviceId: string): Promise<Frame | void>;
  live(deviceId: string, handlers: LiveHandlers): LiveLink;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

type TokenSource = () => Promise<string | null>;

export class HttpClient implements ApiClient {
  readonly kind = 'http';
  constructor(
    private readonly token: TokenSource,
    private readonly base = '/api/v1',
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async call<T>(schema: z.ZodType<T>, path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.token();
    const headers = new Headers(init.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (init.body !== undefined) headers.set('content-type', 'application/json');
    const res = await this.fetcher(this.base + path, { ...init, headers });
    if (!res.ok) {
      let code: string | undefined;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body?.error === 'string') code = body.error;
      } catch {
        /* ignore non-JSON error body */
      }
      throw new ApiError(res.status, code ?? `${init.method ?? 'GET'} ${path}: ${res.status}`, code);
    }
    return schema.parse(res.status === 204 ? undefined : await res.json());
  }

  me() {
    return this.call(ActorMeSchema, '/me');
  }

  async devices() {
    const raw = await this.call(z.array(WorkerDeviceItemSchema), '/devices');
    return raw.map(normalizeDevice);
  }

  async members(deviceId: string) {
    const raw = await this.call(z.array(WorkerMemberItemSchema), `/devices/${enc(deviceId)}/members`);
    return raw.map(normalizeMember);
  }

  updateGrant(deviceId: string, memberId: string, grant: Grant) {
    const parsed = GrantSchema.parse(grant);
    return this.call(GrantSchema, `/devices/${enc(deviceId)}/grants/${enc(memberId)}`, {
      method: 'PUT',
      body: JSON.stringify(parsed),
    });
  }

  async inviteGuest(deviceId: string, input: { name: string; grant: Grant; expiresAt: string }): Promise<Invitation> {
    const grantWithExpiry = GrantSchema.parse({ ...input.grant, expiresAt: input.expiresAt });
    const raw = await this.call(WorkerInvitationResponseSchema, `/devices/${enc(deviceId)}/invitations`, {
      method: 'POST',
      body: JSON.stringify({ kind: 'guest', grant: grantWithExpiry, devices: [deviceId] }),
    });
    const url = raw.url ?? (raw.token ? guestLink(raw.token) : guestLink(raw.id ?? 'invalid'));
    return {
      id: raw.id,
      token: raw.token,
      url,
      expiresAt: raw.expiresAt ?? input.expiresAt,
    };
  }

  async sendCommand(deviceId: string, command: Command): Promise<Frame> {
    const parsed = CommandSchema.parse(command);
    const state = await this.call(WorkerStateSchema, `/devices/${enc(deviceId)}/commands`, {
      method: 'POST',
      body: JSON.stringify(parsed),
    });
    return normalizeState(state);
  }

  connections(spaceId: string) {
    return this.call(z.array(ConnectionSchema), `/spaces/${enc(spaceId)}/connections`);
  }

  createConnection(spaceId: string, input: CreateConnectionInput) {
    const parsed = CreateConnectionInputSchema.parse(input);
    return this.call(ConnectionSchema, `/spaces/${enc(spaceId)}/connections`, {
      method: 'POST',
      body: JSON.stringify(parsed),
    });
  }

  async deleteConnection(spaceId: string, connectionId: string) {
    await this.call(z.undefined(), `/spaces/${enc(spaceId)}/connections/${enc(connectionId)}`, {
      method: 'DELETE',
    });
  }

  async linkDevice(deviceId: string, link: DeviceLinkInput) {
    const parsed = DeviceLinkInputSchema.parse(link);
    await this.call(z.unknown(), `/devices/${enc(deviceId)}`, {
      method: 'PATCH',
      body: JSON.stringify(parsed),
    });
  }

  async stop(deviceId: string) {
    const state = await this.call(WorkerStateSchema, `/devices/${enc(deviceId)}/stop`, { method: 'POST' });
    return normalizeState(state);
  }

  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    // Browsers cannot set headers on a WebSocket, so the bearer travels in `?access_token=`
    // and as the `concurrent.v1` / `bearer.<token>` subprotocol pair for compatibility.
    let socket: WebSocket | null = null;
    let closed = false;
    const queue: ClientMessage[] = [];
    void this.token().then((token) => {
      if (closed) return;
      const baseOrigin = typeof location !== 'undefined' ? location.href : 'http://localhost/';
      const url = new URL(`${this.base}/devices/${enc(deviceId)}/live`, baseOrigin);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      if (token) url.searchParams.set('access_token', token);
      socket = token ? new WebSocket(url, ['concurrent.v1', `bearer.${token}`]) : new WebSocket(url, ['concurrent.v1']);
      socket.onopen = () => queue.splice(0).forEach((m) => socket?.send(JSON.stringify(m)));
      socket.onmessage = (e) => {
        const parsed = WorkerStateSchema.safeParse(safeJson(e.data));
        if (parsed.success) handlers.onFrame(normalizeState(parsed.data));
      };
      socket.onclose = () => {
        if (!closed) handlers.onClose();
      };
    }, handlers.onClose);
    return {
      send(message) {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        else queue.splice(0, queue.length, message);
      },
      close() {
        closed = true;
        socket?.close();
      },
    };
  }
}

const enc = encodeURIComponent;
function safeJson(data: unknown): unknown {
  try {
    return typeof data === 'string' ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

/** How long the simulated device keeps a level without a heartbeat. Same rule as the real device session. */
export const DEADMAN_MS = 1500;
const ACK_DELAY_MS = 60;

/**
 * In-memory stand-in for the Worker. Enforces grant checks, caps and the heartbeat deadman
 * like the real device session does, so the control, games, grants and connections behave
 * honestly without a backend. `dropLink` simulates losing the connection.
 */
export class DemoClient implements ApiClient {
  readonly kind = 'demo';
  private meData: ActorMe = { id: 'ines', kind: 'member', name: 'Inés', spaceId: 'espacio-ines' };
  private devicesData: Device[] = [
    {
      id: 'banda-ines',
      name: 'Banda de muñeca',
      kind: 'pishock',
      spaceId: 'espacio-ines',
      isOwner: false,
      ownerName: 'Inés',
      online: true,
      cap: 60,
      start: 24,
      agreement: 'Hoy, solo vibración.',
      grant: {
        view: true,
        vibrate: true,
        sound: true,
        shock: false,
        maxIntensity: 60,
        maxDuration: 15,
        cooldown: 0,
        games: true,
        webhooks: false,
      },
    },
    {
      id: 'collar-tuyo',
      name: 'Collar propio',
      kind: 'openshock',
      spaceId: 'espacio-propio',
      isOwner: true,
      ownerName: 'Tú',
      online: true,
      cap: 100,
      start: 20,
      grant: { ...FULL_OWNER_GRANT },
    },
    {
      id: 'collar-vera',
      name: 'Collar',
      kind: 'pishock',
      spaceId: 'espacio-vera',
      isOwner: false,
      ownerName: 'Vera',
      online: true,
      cap: 35,
      start: 12,
      agreement: 'Suave, y con aviso.',
      grant: {
        view: true,
        vibrate: true,
        sound: false,
        shock: false,
        maxIntensity: 35,
        maxDuration: 10,
        cooldown: 3,
        games: false,
        webhooks: false,
      },
    },
  ];
  private membersData = new Map<string, Member[]>([
    [
      'banda-ines',
      [
        { id: 'ines', name: 'Inés', kind: 'owner', grant: { ...FULL_OWNER_GRANT } },
        {
          id: 'vera',
          name: 'Vera',
          kind: 'member',
          grant: {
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
          },
        },
        {
          id: 'leo',
          name: 'Leo',
          kind: 'guest',
          expiresAt: todayAt(22),
          grant: {
            ...EMPTY_MEMBER_GRANT,
            maxIntensity: 25,
            expiresAt: todayAt(22),
          },
        },
      ],
    ],
    [
      'collar-tuyo',
      [
        { id: 'tu', name: 'Tú', kind: 'owner', grant: { ...FULL_OWNER_GRANT } },
        {
          id: 'ines',
          name: 'Inés',
          kind: 'member',
          grant: {
            view: true,
            vibrate: true,
            sound: true,
            shock: false,
            maxIntensity: 55,
            maxDuration: 12,
            cooldown: 1,
            games: true,
            webhooks: false,
          },
        },
      ],
    ],
    [
      'collar-vera',
      [
        { id: 'vera', name: 'Vera', kind: 'owner', grant: { ...FULL_OWNER_GRANT } },
        {
          id: 'ines',
          name: 'Inés',
          kind: 'member',
          grant: {
            view: true,
            vibrate: true,
            sound: false,
            shock: false,
            maxIntensity: 35,
            maxDuration: 10,
            cooldown: 3,
            games: false,
            webhooks: false,
          },
        },
      ],
    ],
  ]);
  private connectionsBySpace = new Map<string, Connection[]>([
    [
      'espacio-ines',
      [
        {
          id: 'conn-pishock-1',
          kind: 'pishock',
          label: 'PiShock de Inés',
          createdAt: '2026-12-10T18:00:00Z',
          deviceIds: ['banda-ines'],
        },
      ],
    ],
    [
      'espacio-propio',
      [
        {
          id: 'conn-openshock-1',
          kind: 'openshock',
          label: 'Hub OpenShock casa',
          createdAt: '2026-12-11T19:30:00Z',
          deviceIds: ['collar-tuyo'],
        },
      ],
    ],
  ]);
  private lastCommands: Array<{ deviceId: string; command: Command; at: string }> = [];
  private sessions = new Set<DemoSession>();

  constructor(private readonly delay = ACK_DELAY_MS) {}

  get commandLog() {
    return [...this.lastCommands];
  }

  async me() {
    return structuredClone(this.meData);
  }

  async devices() {
    return structuredClone(this.devicesData);
  }

  async members(deviceId: string) {
    return structuredClone(this.membersData.get(deviceId) ?? []);
  }

  async updateGrant(deviceId: string, memberId: string, grant: Grant) {
    const parsed = GrantSchema.parse(grant);
    const member = this.membersData.get(deviceId)?.find((m) => m.id === memberId);
    if (!member) throw new ApiError(404, 'member not found', 'member_not_found');
    if (member.kind === 'owner') throw new ApiError(403, 'the owner grant is fixed', 'owner_grant_fixed');
    member.grant = structuredClone(parsed);
    member.expiresAt = parsed.expiresAt;
    return structuredClone(parsed);
  }

  async inviteGuest(deviceId: string, input: { name: string; grant: Grant; expiresAt: string }): Promise<Invitation> {
    const grant = GrantSchema.parse({ ...input.grant, expiresAt: input.expiresAt });
    const id = `guest-${Math.random().toString(36).slice(2, 8)}`;
    const token = `demo.${id}.${Math.random().toString(36).slice(2, 10)}`;
    const list = this.membersData.get(deviceId);
    if (list) {
      list.push({
        id,
        name: input.name,
        kind: 'guest',
        expiresAt: input.expiresAt,
        grant,
      });
    }
    return {
      id,
      token,
      url: guestLink(token),
      expiresAt: input.expiresAt,
    };
  }

  async sendCommand(deviceId: string, command: Command): Promise<Frame> {
    const parsed = CommandSchema.parse(command);
    const device = this.devicesData.find((d) => d.id === deviceId);
    if (!device) throw new ApiError(404, 'device not found', 'device_not_found');
    if (parsed.mode === 'stop') {
      await this.stop(deviceId);
      return { requested: 0, acknowledged: 0, ackAt: new Date().toISOString(), connected: true, simulated: true };
    }
    if (!device.isOwner) {
      if (!device.grant[parsed.mode]) throw new ApiError(403, 'mode_denied', 'mode_denied');
      if (device.grant.expiresAt && Date.now() >= Date.parse(device.grant.expiresAt)) {
        throw new ApiError(403, 'expired', 'expired');
      }
    }
    const clampedIntensity = device.isOwner ? parsed.intensity : Math.min(device.grant.maxIntensity, parsed.intensity);
    const clampedDurationMs = device.isOwner
      ? parsed.durationMs
      : Math.min(parsed.durationMs, Math.floor(device.grant.maxDuration * 1000));
    const applied: Command = { ...parsed, intensity: clampedIntensity, durationMs: clampedDurationMs };
    const now = new Date().toISOString();
    this.lastCommands.push({ deviceId, command: applied, at: now });
    return {
      requested: applied.intensity,
      acknowledged: applied.intensity,
      ackAt: now,
      connected: true,
      simulated: true,
    };
  }

  async connections(spaceId: string) {
    return structuredClone(this.connectionsBySpace.get(spaceId) ?? []);
  }

  async createConnection(spaceId: string, input: CreateConnectionInput) {
    // Validate via the real driver schema, then discard the secret config immediately (write-only).
    const parsed = CreateConnectionInputSchema.parse(input);
    const created: Connection = {
      id: `conn-${parsed.kind}-${Math.random().toString(36).slice(2, 8)}`,
      kind: parsed.kind,
      label: parsed.label,
      createdAt: new Date().toISOString(),
      deviceIds: [],
    };
    const list = this.connectionsBySpace.get(spaceId) ?? [];
    list.push(created);
    this.connectionsBySpace.set(spaceId, list);
    return structuredClone(created);
  }

  async deleteConnection(spaceId: string, connectionId: string) {
    const list = this.connectionsBySpace.get(spaceId);
    if (!list) throw new ApiError(404, 'connection not found', 'not_found');
    const idx = list.findIndex((c) => c.id === connectionId);
    if (idx === -1) throw new ApiError(404, 'connection not found', 'not_found');
    list.splice(idx, 1);
  }

  async linkDevice(deviceId: string, link: DeviceLinkInput) {
    const parsed = DeviceLinkInputSchema.parse(link);
    const device = this.devicesData.find((d) => d.id === deviceId);
    const target = [...this.connectionsBySpace.values()].flat().find((c) => c.id === parsed.connectionId);
    if (!device || !target || target.kind !== device.kind) throw new ApiError(400, 'invalid link', 'invalid_link');
    for (const list of this.connectionsBySpace.values())
      for (const c of list) c.deviceIds = c.deviceIds.filter((id) => id !== deviceId);
    target.deviceIds.push(deviceId);
  }

  async stop(deviceId: string) {
    for (const s of this.sessions) if (s.deviceId === deviceId) s.release();
    return { requested: 0, acknowledged: 0, ackAt: new Date().toISOString(), connected: true, simulated: true };
  }

  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    const device = this.devicesData.find((d) => d.id === deviceId);
    if (!device) throw new ApiError(404, 'device not found', 'device_not_found');
    const session = new DemoSession(deviceId, device.cap, handlers, this.delay, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  /** Simulate losing the link: every live session stops answering and closes. */
  dropLink() {
    for (const s of [...this.sessions]) s.drop();
  }
}

/** One simulated device session: cap clamp, acknowledgement after a short delay, deadman on missing heartbeat. */
class DemoSession implements LiveLink {
  private requested = 0;
  private acknowledged = 0;
  private ackAt: string | null = null;
  private deadman: ReturnType<typeof setTimeout> | undefined;
  private ack: ReturnType<typeof setTimeout> | undefined;
  private open = true;

  constructor(
    readonly deviceId: string,
    private readonly cap: number,
    private readonly handlers: LiveHandlers,
    private readonly delay: number,
    private readonly onEnd: () => void,
  ) {
    setTimeout(() => this.emit(), 0);
  }

  send(message: ClientMessage) {
    if (!this.open) return;
    if (message.type === 'release') return this.release();
    this.requested = Math.min(Math.max(Math.round(message.level), 0), this.cap);
    clearTimeout(this.deadman);
    this.deadman = setTimeout(() => this.release(), DEADMAN_MS);
    this.acknowledgeSoon();
  }

  release() {
    clearTimeout(this.deadman);
    this.requested = 0;
    this.acknowledgeSoon();
  }

  private acknowledgeSoon() {
    clearTimeout(this.ack);
    this.ack = setTimeout(() => {
      this.acknowledged = this.requested;
      this.ackAt = new Date().toISOString();
      this.emit();
    }, this.delay);
  }

  private emit() {
    if (!this.open) return;
    this.handlers.onFrame({
      requested: this.requested,
      acknowledged: this.acknowledged,
      ackAt: this.ackAt,
      connected: true,
      simulated: true,
    });
  }

  drop() {
    this.end();
    this.handlers.onClose();
  }

  close() {
    this.end();
  }

  private end() {
    this.open = false;
    clearTimeout(this.deadman);
    clearTimeout(this.ack);
    this.onEnd();
  }
}

function todayAt(hour: number) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
