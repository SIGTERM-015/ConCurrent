// The only module that talks to a server. Screens see `ApiClient` and nothing else.
// Every wire shape comes from @concurrent/core, the contract the Worker also imports.
import {
  API_KEY_PREFIX,
  BEARER_PROTOCOL,
  CLOSE_EXPIRED,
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
  RadioViewSchema,
  DeviceLinkSchema,
  DeviceViewSchema,
  ErrorBodySchema,
  HubCreatedSchema,
  HubInputSchema,
  HubViewSchema,
  GrantChangeSchema,
  GrantSchema,
  InvitationChangeSchema,
  WornChangeSchema,
  HistoryViewSchema,
  InvitationAcceptedSchema,
  InvitationPreviewSchema,
  InvitationSchema,
  InvitationViewSchema,
  LiveFrameSchema,
  MemberSchema,
  MODES,
  SOCKET_PROTOCOL,
  MeChangeSchema,
  MeViewSchema,
  PersonViewSchema,
  ShockerOptionSchema,
  SpaceSchema,
  StateFrameSchema,
  type Command,
  type ConfigView,
  type ConnectionInput,
  type ConsentInput,
  type DeviceChange,
  type DeviceKeyInput,
  type PushSubscriptionInput,
  type DeviceLink,
  type DeviceView,
  type DriverKind,
  type DriverMode,
  type Grant,
  type GrantChange,
  type InvitationChange,
  type WornChange,
  type Invitation,
  type InvitationPreview,
  type InvitationView,
  type LiveFrame,
  type LiveMessage,
  type MeChange,
  type Radio,
} from '@concurrent/core';
import { z } from 'zod';

export type Mode = DriverMode;

/** A device plus the two numbers every control needs: how high it may go and where it starts. */
export type Device = DeviceView & { cap: number; start: number };

export function toDevice(view: DeviceView): Device {
  const cap = view.owner ? 100 : view.grant.maxIntensity;
  return { ...view, cap, start: Math.min(20, cap) };
}

export function allowedModes({ grant, owner }: Pick<DeviceView, 'grant' | 'owner'>): Mode[] {
  return MODES.filter((mode) => owner || (grant[mode] && grant.maxIntensity > 0));
}

/** Shock is never a default: whoever wants it has to pick it. */
export function defaultMode(device: Pick<DeviceView, 'grant' | 'owner'>): Mode | null {
  return allowedModes(device).find((mode) => mode !== 'shock') ?? null;
}

export const linkOf = ({ id }: Pick<InvitationView, 'id'>) => `${location.origin}/g/${id}`;
/** What a program sends as its bearer token. */
export const keyOf = ({ id }: Pick<InvitationView, 'id'>) => API_KEY_PREFIX + id;

/** A browser cannot set headers on a WebSocket. The subprotocol keeps the token out of the URL. */
export function openSocket(path: string, token: string) {
  const url = new URL(path, location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url, [SOCKET_PROTOCOL, BEARER_PROTOCOL + token]);
}

export type LiveHandlers = { onFrame(frame: LiveFrame): void; onClose(code: number): void };
export interface LiveLink {
  /** False when the message could not go out. Nothing is ever queued: a late hold would be output nobody asked for. */
  send(message: LiveMessage): boolean;
  close(): void;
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

/** The keys of the phones and computers that can have the hub of this device on USB. Each has the name of its own. */
export const cableKeys = async (api: ApiClient, deviceId: string) => (await api.keys(deviceId)).filter((key) => key.cable);

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
/** `fresh` skips any cached token. */
type TokenSource = (fresh?: boolean) => Promise<string | null>;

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

export class HttpClient {
  readonly kind: 'http' | 'demo' | 'offline' = 'http';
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
  /** The vibration before the shocks of everyone else, on every device of this person that has none of its own. */
  updateMe(change: MeChange) {
    return this.read(MeViewSchema, 'PATCH', '/me', MeChangeSchema.parse(change));
  }
  /** Everything of this person on the server. */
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
  /** Holds everyone but the owner back or lets them on again, says whether it is worn, or asks for a vibration before their shocks. */
  async updateDevice(id: string, change: DeviceChange, force = false) {
    return toDevice(await this.read(DeviceViewSchema, 'PATCH', `/devices/${enc(id)}${forced(force)}`, change));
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

  /** What reached a device, newest first, for its owner. `before` is the `next` of the page above. */
  history(deviceId: string, before?: number) {
    return this.read(HistoryViewSchema, 'GET', `/devices/${enc(deviceId)}/history${before === undefined ? '' : `?before=${before}`}`);
  }
  renameMember(spaceId: string, userId: string, name: string) {
    return this.read(MemberSchema, 'PATCH', `/spaces/${enc(spaceId)}/members/${enc(userId)}`, { name });
  }
  /** Gives them a permission of its own on this device, which does not follow the general one any more. */
  updateGrant(deviceId: string, userId: string, grant: Grant) {
    return this.read(GrantSchema, 'PUT', `/devices/${enc(deviceId)}/grants/${enc(userId)}`, GrantSchema.parse(grant));
  }
  async removeMember(spaceId: string, userId: string) {
    await this.request('DELETE', `/spaces/${enc(spaceId)}/members/${enc(userId)}`);
  }
  /** Everyone in a space of this person, and what each may do on each of its devices. */
  people(spaceId: string) {
    return this.read(z.array(PersonViewSchema), 'GET', `/spaces/${enc(spaceId)}/people`);
  }
  /** The links to any device of that space that can still be used, newest first. */
  links(spaceId: string) {
    return this.read(z.array(InvitationViewSchema), 'GET', `/spaces/${enc(spaceId)}/invitations`);
  }
  /** One link for one device, for several or for all that there are now. */
  inviteTo(spaceId: string, invitation: Invitation) {
    return this.read(InvitationViewSchema, 'POST', `/spaces/${enc(spaceId)}/invitations`, InvitationSchema.parse(invitation));
  }
  /** Puts several devices of the owner on or takes them off at once. The people who are told hear of it once. */
  wear(spaceId: string, change: WornChange) {
    return this.read(z.array(DeviceViewSchema), 'PATCH', `/spaces/${enc(spaceId)}/worn`, WornChangeSchema.parse(change)).then((views) => views.map(toDevice));
  }
  /** The general permission of a person: it changes every device that follows it. */
  updateGeneral(spaceId: string, userId: string, grant: Grant) {
    return this.read(GrantSchema, 'PUT', `/spaces/${enc(spaceId)}/members/${enc(userId)}/grant`, GrantSchema.parse(grant));
  }
  /** Holds somebody back on every device of this person, or lets them on again where they were before. */
  async pausePerson(userId: string, paused: boolean) {
    await this.request('PATCH', `/people/${enc(userId)}`, { paused });
  }
  /** Makes a device follow the general permission, or holds them back on it alone. Answers with what counts there. */
  changeGrant(deviceId: string, userId: string, change: GrantChange) {
    return this.read(GrantSchema, 'PATCH', `/devices/${enc(deviceId)}/grants/${enc(userId)}`, GrantChangeSchema.parse(change));
  }
  /** The general permission of a link, and those of the devices that have another. */
  changeInvitation(spaceId: string, id: string, change: InvitationChange) {
    return this.read(InvitationViewSchema, 'PUT', `/spaces/${enc(spaceId)}/invitations/${enc(id)}`, InvitationChangeSchema.parse(change));
  }
  /** Holds a link back on all of its devices, or lets it on again, whatever it allows by then. */
  pauseInvitation(spaceId: string, id: string, paused: boolean) {
    return this.read(InvitationViewSchema, 'PATCH', `/spaces/${enc(spaceId)}/invitations/${enc(id)}`, { paused });
  }
  async revokeInvitation(spaceId: string, invitationId: string) {
    await this.request('DELETE', `/spaces/${enc(spaceId)}/invitations/${enc(invitationId)}`);
  }

  /** Take the invitation of a link into this account. Answers with the devices it opens. */
  async acceptInvitation(id: string) {
    return (await this.read(InvitationAcceptedSchema, 'POST', `/invitations/${enc(id)}/accept`)).deviceIds;
  }

  /** What an integration asks for. `search` is the query it sent the person with. */
  consent(search: string) {
    return this.read(ConsentViewSchema, 'GET', '/oauth/request' + search);
  }
  /** Says yes, and answers with the address that takes the person back. */
  async authorise(search: string, input: ConsentInput) {
    return (await this.read(ConsentAnswerSchema, 'POST', '/oauth/request' + search, ConsentInputSchema.parse(input))).redirect;
  }
  /** The integrations on a device: an owner sees everybody's. */
  integrations(deviceId: string) {
    return this.read(z.array(IntegrationViewSchema), 'GET', `/devices/${enc(deviceId)}/integrations`);
  }
  updateIntegration(deviceId: string, id: string, grant: Grant) {
    return this.read(IntegrationViewSchema, 'PUT', `/devices/${enc(deviceId)}/integrations/${enc(id)}/grant`, GrantSchema.parse(grant));
  }
  pauseIntegration(deviceId: string, id: string, paused: boolean) {
    return this.read(IntegrationViewSchema, 'PATCH', `/devices/${enc(deviceId)}/integrations/${enc(id)}/grant`, { paused });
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
  /** A hub with OpenShock that has this server as its own. With the same id again it gets another secret, and the one before ends. */
  makeHub(spaceId: string, id: string, name: string) {
    return this.read(HubCreatedSchema, 'PUT', `/spaces/${enc(spaceId)}/hubs/${enc(id)}`, HubInputSchema.parse({ name }));
  }
  /** Whether it is connected now. */
  hubView(spaceId: string, id: string) {
    return this.read(HubViewSchema, 'GET', `/spaces/${enc(spaceId)}/hubs/${enc(id)}`);
  }
  /** The shockers of a stored account. It fails with the provider's reason when the credentials are wrong. */
  shockers(spaceId: string, id: string) {
    const path = `/spaces/${enc(spaceId)}/connections/${enc(id)}/shockers`;
    return this.read(z.array(ShockerOptionSchema), 'GET', path);
  }

  sendCommand(deviceId: string, command: Command) {
    const body = CommandSchema.parse(command);
    return this.read(StateFrameSchema, 'POST', `/devices/${enc(deviceId)}/commands`, body, this.commands.signal);
  }
  /** The buttons of a device: an owner sees everybody's. */
  keys(deviceId: string) {
    return this.read(z.array(DeviceKeyViewSchema), 'GET', `/devices/${enc(deviceId)}/keys`);
  }
  async revokeKey(deviceId: string, keyId: string) {
    await this.request('DELETE', `/devices/${enc(deviceId)}/keys/${enc(keyId)}`);
  }
  /** Another secret for the key of a cable that this person made. The one before ends. */
  renewKey(deviceId: string, keyId: string) {
    return this.read(DeviceKeyCreatedSchema, 'POST', `/devices/${enc(deviceId)}/keys/${enc(keyId)}/secret`);
  }
  /** How a hub with OpenShock calls the shocker of this device. Null when nobody says it. */
  async radio(deviceId: string) {
    return (await this.read(RadioViewSchema, 'GET', `/devices/${enc(deviceId)}/radio`)).radio;
  }
  /** For one on USB or on a hub of this server. Whoever has the hub is told before this answers. */
  async setRadio(deviceId: string, radio: Radio) {
    return (await this.read(RadioViewSchema, 'PUT', `/devices/${enc(deviceId)}/radio`, radio)).radio ?? radio;
  }
  /** What a browser needs to take pushes from this server. */
  async pushKey() {
    return (await this.read(PushKeyViewSchema, 'GET', '/push-key')).publicKey;
  }
  async takePushes(input: PushSubscriptionInput) {
    await this.request('PUT', '/push', input);
  }
  async dropPushes(endpoint: string) {
    await this.request('DELETE', '/push', { endpoint });
  }
  /** Whether someone is told when the owner puts the device on. */
  async setTold(deviceId: string, userId: string, told: boolean) {
    await this.request(told ? 'PUT' : 'DELETE', `/devices/${enc(deviceId)}/told/${enc(userId)}`);
  }
  /** What this person says to being told. */
  async answerTold(deviceId: string, takes: boolean) {
    await this.request('PUT', `/devices/${enc(deviceId)}/told`, { takes });
  }
  /** A key that reads this device, stops it and sends one fixed shot, or that has its hub on USB. Its secret is only told here. */
  createKey(deviceId: string, input: DeviceKeyInput) {
    const body = DeviceKeyInputSchema.parse(input);
    return this.read(DeviceKeyCreatedSchema, 'POST', `/devices/${enc(deviceId)}/keys`, body);
  }
  /** Goes over plain HTTP so it works when the live socket does not. */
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
        socket = openSocket(`${this.base}/devices/${enc(deviceId)}/live`, token);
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

/** What the screens see. The demo and the offline panel have the same. */
export type ApiClient = Pick<HttpClient, keyof HttpClient>;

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
