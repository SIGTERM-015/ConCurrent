// The only module that talks to a server. Screens see `ApiClient` and nothing else.
// Every wire shape comes from @concurrent/core, the contract the Worker also imports.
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
  DeviceLinkSchema,
  DeviceMemberViewSchema,
  DeviceViewSchema,
  ErrorBodySchema,
  GrantSchema,
  HistoryViewSchema,
  InvitationAcceptedSchema,
  InvitationPreviewSchema,
  InvitationSchema,
  InvitationViewSchema,
  LiveFrameSchema,
  MemberSchema,
  MeViewSchema,
  ShockerOptionSchema,
  SpaceSchema,
  StateFrameSchema,
  type Command,
  type ConfigView,
  type ConnectionInput,
  type ConnectionView,
  type ConsentInput,
  type ConsentView,
  type IntegrationView,
  type DeviceKeyCreated,
  type DeviceKeyInput,
  type PushSubscriptionInput,
  type DeviceKeyView,
  type DeviceLink,
  type DeviceMemberView,
  type DeviceView,
  type DriverKind,
  type DriverMode,
  type Grant,
  type HistoryView,
  type Invitation,
  type InvitationPreview,
  type InvitationView,
  type LiveFrame,
  type LiveMessage,
  type Member,
  type MeView,
  type ShockerOption,
  type Space,
  type StateFrame,
} from '@concurrent/core';
import { z } from 'zod';

export type Mode = DriverMode;

/** A device plus the two numbers every control needs: how high it may go and where it starts. */
export type Device = DeviceView & { cap: number; start: number };

/** What the owner can change in one tap. A pause with an end is `pausedUntil`, one without is `paused`. `warn` is the vibration before the shocks of the others. */
export type DeviceChange = { worn: boolean } | { paused: boolean } | { pausedUntil: string } | { warn: number | null };

export function toDevice(view: DeviceView): Device {
  const cap = view.owner ? 100 : view.grant.maxIntensity;
  return { ...view, cap, start: Math.min(20, cap) };
}

/** A device after its owner changed it. Whoever has no server to ask does as it does. */
export function changed(view: DeviceView, change: DeviceChange): DeviceView {
  if ('pausedUntil' in change) return { ...view, paused: true, ...change };
  const resumed = 'paused' in change || ('worn' in change && !change.worn && view.pausedUntil !== null);
  return { ...view, ...(resumed && { paused: false, pausedUntil: null }), ...change };
}

export const MODES: readonly Mode[] = ['vibrate', 'sound', 'shock'];
export function allowedModes({ grant, owner }: Pick<DeviceView, 'grant' | 'owner'>): Mode[] {
  return MODES.filter((mode) => owner || (grant[mode] && grant.maxIntensity > 0));
}

/** Electro is never a default: whoever wants it has to pick it. */
export function defaultMode(device: Pick<DeviceView, 'grant' | 'owner'>): Mode | null {
  return allowedModes(device).find((mode) => mode !== 'shock') ?? null;
}

export const linkOf = ({ id }: Pick<InvitationView, 'id'>) => `${location.origin}/g/${id}`;
/** What a program sends as its bearer token. */
export const keyOf = ({ id }: Pick<InvitationView, 'id'>) => `cg_${id}`;
/** Everything about a new invitation but the device, which the route names. */
export type InvitationInput = Omit<Invitation, 'devices'>;

/** Close codes of the live socket that mean something. Anything else is a dropped link. */
export const CLOSE_EXPIRED = 4401;
export const CLOSE_DENIED = 4403;

export type LiveHandlers = { onFrame(frame: LiveFrame): void; onClose(code: number): void };
export interface LiveLink {
  /** False when the message could not go out. Nothing is ever queued: a late hold would be output nobody asked for. */
  send(message: LiveMessage): boolean;
  close(): void;
}

export interface ApiClient {
  readonly kind: 'http' | 'demo' | 'offline';
  me(): Promise<MeView>;
  /** Everything of this person on the server. */
  deleteMe(force?: boolean): Promise<void>;
  createSpace(name: string): Promise<Space>;
  devices(): Promise<Device[]>;
  device(deviceId: string): Promise<Device>;
  createDevice(spaceId: string, input: { name: string; kind: DriverKind }): Promise<Device>;
  /** Holds everyone but the owner back or lets them on again, says whether it is worn, or asks for a vibration before their shocks. */
  updateDevice(deviceId: string, change: DeviceChange): Promise<Device>;
  deleteDevice(deviceId: string, force?: boolean): Promise<void>;
  linkDevice(deviceId: string, link: DeviceLink, force?: boolean): Promise<Device>;
  unlinkDevice(deviceId: string, force?: boolean): Promise<Device>;
  /** What reached a device, newest first, for its owner. `before` is the `next` of the page above. */
  history(deviceId: string, before?: number): Promise<HistoryView>;
  members(deviceId: string): Promise<DeviceMemberView[]>;
  renameMember(spaceId: string, userId: string, name: string): Promise<Member>;
  updateGrant(deviceId: string, userId: string, grant: Grant): Promise<Grant>;
  removeMember(spaceId: string, userId: string): Promise<void>;
  /** The links to this device that can still be used, newest first. */
  invitations(deviceId: string): Promise<InvitationView[]>;
  invite(deviceId: string, input: InvitationInput): Promise<InvitationView>;
  updateInvitation(spaceId: string, invitationId: string, grant: Grant): Promise<InvitationView>;
  revokeInvitation(spaceId: string, invitationId: string): Promise<void>;
  /** Take the invitation of a link into this account. Answers with the devices it opens. */
  acceptInvitation(invitationId: string): Promise<string[]>;
  /** What an integration asks for. `search` is the query it sent the person with. */
  consent(search: string): Promise<ConsentView>;
  /** Says yes, and answers with the address that takes the person back. */
  authorise(search: string, input: ConsentInput): Promise<string>;
  /** The integrations on a device: an owner sees everybody's. */
  integrations(deviceId: string): Promise<IntegrationView[]>;
  updateIntegration(deviceId: string, integrationId: string, grant: Grant): Promise<IntegrationView>;
  revokeIntegration(deviceId: string, integrationId: string): Promise<void>;
  connections(spaceId: string): Promise<ConnectionView[]>;
  createConnection(spaceId: string, input: ConnectionInput): Promise<ConnectionView>;
  deleteConnection(spaceId: string, connectionId: string, force?: boolean): Promise<void>;
  /** The shockers of a stored account. It fails with the provider's reason when the credentials are wrong. */
  shockers(spaceId: string, connectionId: string): Promise<ShockerOption[]>;
  sendCommand(deviceId: string, command: Command): Promise<StateFrame>;
  /** A key that reads this device, stops it and sends one fixed shot. Its secret is only told here. */
  /** The buttons of a device: an owner sees everybody's. */
  keys(deviceId: string): Promise<DeviceKeyView[]>;
  createKey(deviceId: string, input: DeviceKeyInput): Promise<DeviceKeyCreated>;
  revokeKey(deviceId: string, keyId: string): Promise<void>;
  /** What a browser needs to take pushes from this server. */
  pushKey(): Promise<string>;
  takePushes(input: PushSubscriptionInput): Promise<void>;
  dropPushes(endpoint: string): Promise<void>;
  /** Whether someone is told when the owner puts the device on. */
  setTold(deviceId: string, userId: string, told: boolean): Promise<void>;
  /** What this person says to being told. */
  answerTold(deviceId: string, takes: boolean): Promise<void>;
  /** Goes over plain HTTP so it works when the live socket does not. */
  stop(deviceId: string): Promise<StateFrame>;
  live(deviceId: string, handlers: LiveHandlers): LiveLink;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
  ) {
    super(code);
  }
}

/** The key of the phone that has this device on its cable. Its name is the one of the phone. */
export const cableKey = async (api: ApiClient, deviceId: string) => (await api.keys(deviceId)).find((key) => key.cable);

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
/** `fresh` skips any cached token. */
export type TokenSource = (fresh?: boolean) => Promise<string | null>;

/** Called unbound: browsers reject `fetch` when it runs as a method of another object. */
const browserFetch: Fetcher = (input, init) => fetch(input, init);
const TIMEOUT_MS = 20_000;
/** Clerk keeps retrying on a bad network. Whoever retries a stop has to hear about it sooner. */
const TOKEN_TIMEOUT_MS = 5000;
/** Holds are dropped, never piled up, once this many bytes wait in a slow socket. The release goes behind them. */
const MAX_BUFFERED = 256;

export async function loadConfig(fetcher: Fetcher = browserFetch): Promise<ConfigView> {
  const res = await fetcher('/config', { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new ApiError(res.status, 'config_unavailable');
  return ConfigViewSchema.parse(await res.json());
}

/** What a link offers, for someone who may not have an account yet. */
export async function loadInvitation(id: string, fetcher: Fetcher = browserFetch): Promise<InvitationPreview> {
  const res = await fetcher(`/api/v1/invitations/${enc(id)}`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'invitation_not_found' : 'unexpected_answer');
  return InvitationPreviewSchema.parse(await res.json());
}

export class HttpClient implements ApiClient {
  readonly kind: ApiClient['kind'] = 'http';
  private commands = new AbortController();

  constructor(
    private readonly token: TokenSource,
    private readonly fetcher: Fetcher = browserFetch,
    private readonly base = '/api/v1',
  ) {}

  private async request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const token = await Promise.race([
      this.token(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new TypeError('No token in time')), TOKEN_TIMEOUT_MS)),
    ]);
    signal?.throwIfAborted();
    const headers = new Headers();
    if (token) headers.set('authorization', `Bearer ${token}`);
    if (body !== undefined) headers.set('content-type', 'application/json');
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await this.fetcher(this.base + path, {
      method,
      headers,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      // A stop sent while the page goes away still has to arrive.
      keepalive: path.endsWith('/stop'),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.ok) return res;
    const error = ErrorBodySchema.safeParse(await res.json().catch(() => null));
    throw error.success
      ? new ApiError(res.status, error.data.error, error.data.detail)
      : new ApiError(res.status, 'unexpected_answer');
  }

  private async read<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown, signal?: AbortSignal) {
    return schema.parse(await (await this.request(method, path, body, signal)).json());
  }

  me() {
    return this.read(MeViewSchema, 'GET', '/me');
  }
  async deleteMe(force = false) {
    await this.request('DELETE', `/me${forced(force)}`);
  }
  createSpace(name: string) {
    return this.read(SpaceSchema, 'POST', '/spaces', { name });
  }

  async devices() {
    return (await this.read(z.array(DeviceViewSchema), 'GET', '/devices')).map(toDevice);
  }
  async device(id: string) {
    return toDevice(await this.read(DeviceViewSchema, 'GET', `/devices/${enc(id)}`));
  }
  async createDevice(spaceId: string, input: { name: string; kind: DriverKind }) {
    return toDevice(await this.read(DeviceViewSchema, 'POST', `/spaces/${enc(spaceId)}/devices`, input));
  }
  async updateDevice(id: string, change: DeviceChange) {
    return toDevice(await this.read(DeviceViewSchema, 'PATCH', `/devices/${enc(id)}`, change));
  }
  async deleteDevice(id: string, force = false) {
    await this.request('DELETE', `/devices/${enc(id)}${forced(force)}`);
  }
  async linkDevice(id: string, link: DeviceLink, force = false) {
    const body = DeviceLinkSchema.parse(link);
    return toDevice(await this.read(DeviceViewSchema, 'PUT', `/devices/${enc(id)}/link${forced(force)}`, body));
  }
  async unlinkDevice(id: string, force = false) {
    return toDevice(await this.read(DeviceViewSchema, 'DELETE', `/devices/${enc(id)}/link${forced(force)}`));
  }

  history(deviceId: string, before?: number) {
    return this.read(HistoryViewSchema, 'GET', `/devices/${enc(deviceId)}/history${before === undefined ? '' : `?before=${before}`}`);
  }
  members(deviceId: string) {
    return this.read(z.array(DeviceMemberViewSchema), 'GET', `/devices/${enc(deviceId)}/members`);
  }
  renameMember(spaceId: string, userId: string, name: string) {
    return this.read(MemberSchema, 'PATCH', `/spaces/${enc(spaceId)}/members/${enc(userId)}`, { name });
  }
  updateGrant(deviceId: string, userId: string, grant: Grant) {
    return this.read(GrantSchema, 'PUT', `/devices/${enc(deviceId)}/grants/${enc(userId)}`, GrantSchema.parse(grant));
  }
  async removeMember(spaceId: string, userId: string) {
    await this.request('DELETE', `/spaces/${enc(spaceId)}/members/${enc(userId)}`);
  }
  invitations(deviceId: string) {
    return this.read(z.array(InvitationViewSchema), 'GET', `/devices/${enc(deviceId)}/invitations`);
  }
  invite(deviceId: string, input: InvitationInput) {
    const body = InvitationSchema.parse({ ...input, devices: [deviceId] });
    return this.read(InvitationViewSchema, 'POST', `/devices/${enc(deviceId)}/invitations`, body);
  }
  updateInvitation(spaceId: string, id: string, grant: Grant) {
    const path = `/spaces/${enc(spaceId)}/invitations/${enc(id)}/grant`;
    return this.read(InvitationViewSchema, 'PUT', path, GrantSchema.parse(grant));
  }
  async revokeInvitation(spaceId: string, invitationId: string) {
    await this.request('DELETE', `/spaces/${enc(spaceId)}/invitations/${enc(invitationId)}`);
  }

  async acceptInvitation(id: string) {
    return (await this.read(InvitationAcceptedSchema, 'POST', `/invitations/${enc(id)}/accept`)).deviceIds;
  }

  consent(search: string) {
    return this.read(ConsentViewSchema, 'GET', '/oauth/request' + search);
  }
  async authorise(search: string, input: ConsentInput) {
    return (await this.read(ConsentAnswerSchema, 'POST', '/oauth/request' + search, ConsentInputSchema.parse(input))).redirect;
  }
  integrations(deviceId: string) {
    return this.read(z.array(IntegrationViewSchema), 'GET', `/devices/${enc(deviceId)}/integrations`);
  }
  updateIntegration(deviceId: string, id: string, grant: Grant) {
    return this.read(IntegrationViewSchema, 'PUT', `/devices/${enc(deviceId)}/integrations/${enc(id)}/grant`, GrantSchema.parse(grant));
  }
  async revokeIntegration(deviceId: string, id: string) {
    await this.request('DELETE', `/devices/${enc(deviceId)}/integrations/${enc(id)}`);
  }

  connections(spaceId: string) {
    return this.read(z.array(ConnectionViewSchema), 'GET', `/spaces/${enc(spaceId)}/connections`);
  }
  createConnection(spaceId: string, input: ConnectionInput) {
    const body = ConnectionInputSchema.parse(input);
    return this.read(ConnectionViewSchema, 'POST', `/spaces/${enc(spaceId)}/connections`, body);
  }
  async deleteConnection(spaceId: string, id: string, force = false) {
    await this.request('DELETE', `/spaces/${enc(spaceId)}/connections/${enc(id)}${forced(force)}`);
  }
  shockers(spaceId: string, id: string) {
    const path = `/spaces/${enc(spaceId)}/connections/${enc(id)}/shockers`;
    return this.read(z.array(ShockerOptionSchema), 'GET', path);
  }

  sendCommand(deviceId: string, command: Command) {
    const body = CommandSchema.parse(command);
    return this.read(StateFrameSchema, 'POST', `/devices/${enc(deviceId)}/commands`, body, this.commands.signal);
  }
  keys(deviceId: string) {
    return this.read(z.array(DeviceKeyViewSchema), 'GET', `/devices/${enc(deviceId)}/keys`);
  }
  async revokeKey(deviceId: string, keyId: string) {
    await this.request('DELETE', `/devices/${enc(deviceId)}/keys/${enc(keyId)}`);
  }
  async pushKey() {
    return (await this.read(PushKeyViewSchema, 'GET', '/push-key')).publicKey;
  }
  async takePushes(input: PushSubscriptionInput) {
    await this.request('PUT', '/push', input);
  }
  async dropPushes(endpoint: string) {
    await this.request('DELETE', '/push', { endpoint });
  }
  async setTold(deviceId: string, userId: string, told: boolean) {
    await this.request(told ? 'PUT' : 'DELETE', `/devices/${enc(deviceId)}/told/${enc(userId)}`);
  }
  async answerTold(deviceId: string, takes: boolean) {
    await this.request('PUT', `/devices/${enc(deviceId)}/told`, { takes });
  }
  createKey(deviceId: string, input: DeviceKeyInput) {
    const body = DeviceKeyInputSchema.parse(input);
    return this.read(DeviceKeyCreatedSchema, 'POST', `/devices/${enc(deviceId)}/keys`, body);
  }
  stop(deviceId: string) {
    // A command still waiting for its token must not leave after the stop.
    this.commands.abort();
    this.commands = new AbortController();
    return this.read(StateFrameSchema, 'POST', `/devices/${enc(deviceId)}/stop`);
  }

  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    let socket: WebSocket | null = null;
    let closed = false;
    let renewal: ReturnType<typeof setTimeout> | undefined;
    const end = (code: number) => {
      if (closed) return;
      closed = true;
      clearTimeout(renewal);
      handlers.onClose(code);
    };
    const renewAfter = (token: string) => {
      const life = tokenLifeMs(token);
      if (life !== null) renewal = setTimeout(() => void renew(token), Math.min((life * 2) / 3, 2 ** 31 - 1));
    };
    const renew = async (current: string) => {
      try {
        const next = await this.token(true);
        // A public link has one token for its whole life, so there is nothing to renew.
        if (closed || !next || next === current) return;
        socket?.send(JSON.stringify({ type: 'auth', token: next } satisfies LiveMessage));
        renewAfter(next);
      } catch {
        if (!closed) renewal = setTimeout(() => void renew(current), 2000);
      }
    };
    void this.token(true).then(
      (token) => {
        if (closed) return;
        if (!token) return end(CLOSE_EXPIRED);
        const url = new URL(`${this.base}/devices/${enc(deviceId)}/live`, location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        // A browser cannot set headers on a WebSocket. The subprotocol keeps the token out of the URL.
        socket = new WebSocket(url, ['concurrent.v1', `bearer.${token}`]);
        socket.onopen = () => renewAfter(token);
        socket.onmessage = (e) => {
          const frame = LiveFrameSchema.safeParse(json(e.data));
          if (frame.success && !closed) handlers.onFrame(frame.data);
        };
        socket.onclose = (e) => end(e.code);
      },
      () => end(1006),
    );
    return {
      send(message) {
        if (closed || socket?.readyState !== WebSocket.OPEN) return false;
        if (message.type === 'hold' && socket.bufferedAmount > MAX_BUFFERED) return false;
        socket.send(JSON.stringify(message));
        return true;
      },
      close() {
        closed = true;
        clearTimeout(renewal);
        socket?.close(1000);
      },
    };
  }
}

const enc = encodeURIComponent;
const forced = (force: boolean) => (force ? '?force=true' : '');

function json(data: unknown): unknown {
  try {
    return typeof data === 'string' ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

/** How long a JWT lasts from issue to expiry, or null. A difference, so a wrong clock on this phone does not matter. */
export function tokenLifeMs(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const claims = z
      .object({ iat: z.number(), exp: z.number() })
      .safeParse(JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))));
    return claims.success && claims.data.exp > claims.data.iat ? (claims.data.exp - claims.data.iat) * 1000 : null;
  } catch {
    return null;
  }
}
