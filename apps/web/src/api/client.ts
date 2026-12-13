// The only module that talks to a server. Screens see `ApiClient` and nothing else.
// `HttpClient` speaks to the Worker at /api/v1. `DemoClient` simulates it in memory so the app runs standalone.
import { z } from 'zod/mini';

const Mode = z.enum(['vibrate', 'sound', 'shock']);
const Level = z.int().check(z.gte(0), z.lte(100));

const DeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  mode: Mode,
  owner: z.object({ id: z.string(), name: z.string() }),
  /** The other person's cap for the signed-in actor, 0..100. */
  cap: Level,
  /** The agreed starting level, 0..cap. */
  start: Level,
  agreement: z.optional(z.string()),
});

const GrantSchema = z.object({ view: z.boolean(), vibrate: z.boolean(), games: z.boolean() });

const MemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['owner', 'member', 'guest']),
  expiresAt: z.optional(z.string()),
  grant: GrantSchema,
});

const ConnectionSchema = z.object({
  id: z.string(),
  kind: z.enum(['pishock', 'openshock', 'webhook', 'band']),
  name: z.string(),
  linked: z.boolean(),
  detail: z.string(),
});

const InvitationSchema = z.object({ url: z.string(), expiresAt: z.string() });

/** Frame the device's live session sends after every change and every acknowledged heartbeat. */
const FrameSchema = z.object({
  requested: Level,
  acknowledged: Level,
  ackAt: z.nullable(z.string()),
  connected: z.boolean(),
});

export type Mode = z.infer<typeof Mode>;
export type Device = z.infer<typeof DeviceSchema>;
export type Grant = z.infer<typeof GrantSchema>;
export type Member = z.infer<typeof MemberSchema>;
export type Connection = z.infer<typeof ConnectionSchema>;
export type Invitation = z.infer<typeof InvitationSchema>;
export type Frame = z.infer<typeof FrameSchema>;
export type ClientMessage = { type: 'hold'; level: number } | { type: 'release' };

export type LiveHandlers = { onFrame(frame: Frame): void; onClose(): void };
export interface LiveLink {
  send(message: ClientMessage): void;
  close(): void;
}

export interface ApiClient {
  readonly kind: 'http' | 'demo';
  devices(): Promise<Device[]>;
  members(deviceId: string): Promise<Member[]>;
  updateGrant(deviceId: string, memberId: string, grant: Grant): Promise<Member>;
  invite(deviceId: string, name: string, hours: number): Promise<Invitation>;
  connections(): Promise<Connection[]>;
  setLinked(connectionId: string, linked: boolean): Promise<Connection>;
  /** Emergency stop. Goes over plain HTTP so it works even when the live socket is down. */
  stop(deviceId: string): Promise<void>;
  live(deviceId: string, handlers: LiveHandlers): LiveLink;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type TokenSource = () => Promise<string | null>;

export class HttpClient implements ApiClient {
  readonly kind = 'http';
  constructor(private readonly token: TokenSource, private readonly base = '/api/v1') {}

  private async call<T>(schema: z.ZodMiniType<T>, path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.token();
    const headers = new Headers(init.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (init.body) headers.set('content-type', 'application/json');
    const res = await fetch(this.base + path, { ...init, headers });
    if (!res.ok) throw new ApiError(res.status, `${init.method ?? 'GET'} ${path}: ${res.status}`);
    return schema.parse(res.status === 204 ? undefined : await res.json());
  }

  devices() {
    return this.call(z.array(DeviceSchema), '/devices');
  }
  members(deviceId: string) {
    return this.call(z.array(MemberSchema), `/devices/${enc(deviceId)}/members`);
  }
  updateGrant(deviceId: string, memberId: string, grant: Grant) {
    return this.call(MemberSchema, `/devices/${enc(deviceId)}/members/${enc(memberId)}/grant`, {
      method: 'PUT',
      body: JSON.stringify(grant),
    });
  }
  invite(deviceId: string, name: string, hours: number) {
    return this.call(InvitationSchema, `/devices/${enc(deviceId)}/invitations`, {
      method: 'POST',
      body: JSON.stringify({ name, hours }),
    });
  }
  connections() {
    return this.call(z.array(ConnectionSchema), '/connections');
  }
  setLinked(connectionId: string, linked: boolean) {
    return this.call(ConnectionSchema, `/connections/${enc(connectionId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ linked }),
    });
  }
  async stop(deviceId: string) {
    await this.call(z.unknown(), `/devices/${enc(deviceId)}/stop`, { method: 'POST' });
  }

  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    // Browsers cannot set headers on a WebSocket, so the bearer travels as a query parameter.
    let socket: WebSocket | null = null;
    let closed = false;
    const queue: ClientMessage[] = [];
    void this.token().then((token) => {
      if (closed) return;
      const url = new URL(`${this.base}/devices/${enc(deviceId)}/live`, location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      if (token) url.searchParams.set('access_token', token);
      socket = new WebSocket(url);
      socket.onopen = () => queue.splice(0).forEach((m) => socket?.send(JSON.stringify(m)));
      socket.onmessage = (e) => {
        const frame = FrameSchema.safeParse(safeJson(e.data));
        if (frame.success) handlers.onFrame(frame.data);
      };
      socket.onclose = () => {
        if (!closed) handlers.onClose();
      };
    }, handlers.onClose);
    return {
      send(message) {
        // Before the socket opens only the latest intent matters: a later hold or release replaces an earlier one.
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
 * In-memory stand-in for the Worker. Enforces the cap and the heartbeat deadman like the device session does,
 * so the control behaves honestly without a backend. `dropLink` simulates losing the connection.
 */
export class DemoClient implements ApiClient {
  readonly kind = 'demo';
  private devicesData: Device[] = [
    {
      id: 'banda-ines',
      name: 'Banda de muñeca',
      mode: 'vibrate',
      owner: { id: 'ines', name: 'Inés' },
      cap: 60,
      start: 24,
      agreement: 'Hoy, solo vibración.',
    },
    {
      id: 'collar-vera',
      name: 'Collar',
      mode: 'vibrate',
      owner: { id: 'vera', name: 'Vera' },
      cap: 35,
      start: 12,
      agreement: 'Suave, y con aviso.',
    },
  ];
  private membersData = new Map<string, Member[]>([
    [
      'banda-ines',
      [
        { id: 'ines', name: 'Inés', kind: 'owner', grant: { view: true, vibrate: true, games: true } },
        { id: 'vera', name: 'Vera', kind: 'member', grant: { view: true, vibrate: true, games: true } },
        {
          id: 'leo',
          name: 'Leo',
          kind: 'guest',
          expiresAt: todayAt(22),
          grant: { view: true, vibrate: false, games: false },
        },
      ],
    ],
    [
      'collar-vera',
      [
        { id: 'vera', name: 'Vera', kind: 'owner', grant: { view: true, vibrate: true, games: true } },
        { id: 'ines', name: 'Inés', kind: 'member', grant: { view: true, vibrate: true, games: false } },
      ],
    ],
  ]);
  private connectionsData: Connection[] = [
    { id: 'pishock', kind: 'pishock', name: 'PiShock', linked: true, detail: 'Hub de prueba' },
    { id: 'openshock', kind: 'openshock', name: 'OpenShock', linked: false, detail: 'Sin vincular' },
    { id: 'webhook', kind: 'webhook', name: 'Webhooks', linked: true, detail: 'Evento «saludo» a notificación' },
    { id: 'band', kind: 'band', name: 'Banda', linked: true, detail: 'Banda de muñeca de Inés' },
  ];
  private sessions = new Set<DemoSession>();

  constructor(private readonly delay = ACK_DELAY_MS) {}

  async devices() {
    return structuredClone(this.devicesData);
  }
  async members(deviceId: string) {
    return structuredClone(this.membersData.get(deviceId) ?? []);
  }
  async updateGrant(deviceId: string, memberId: string, grant: Grant) {
    const member = this.membersData.get(deviceId)?.find((m) => m.id === memberId);
    if (!member) throw new ApiError(404, 'member not found');
    if (member.kind === 'owner') throw new ApiError(403, 'the owner grant is fixed');
    member.grant = { ...grant };
    return structuredClone(member);
  }
  async invite(deviceId: string, name: string, hours: number) {
    const expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
    const id = `guest-${Math.random().toString(36).slice(2, 8)}`;
    this.membersData.get(deviceId)?.push({
      id,
      name,
      kind: 'guest',
      expiresAt,
      grant: { view: true, vibrate: false, games: false },
    });
    return { url: `${location.origin}/g/demo-${id}`, expiresAt };
  }
  async connections() {
    return structuredClone(this.connectionsData);
  }
  async setLinked(connectionId: string, linked: boolean) {
    const c = this.connectionsData.find((x) => x.id === connectionId);
    if (!c) throw new ApiError(404, 'connection not found');
    c.linked = linked;
    if (c.kind === 'openshock') c.detail = linked ? 'Vinculado' : 'Sin vincular';
    return structuredClone(c);
  }
  async stop(deviceId: string) {
    for (const s of this.sessions) if (s.deviceId === deviceId) s.release();
  }

  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    const device = this.devicesData.find((d) => d.id === deviceId);
    if (!device) throw new ApiError(404, 'device not found');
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
