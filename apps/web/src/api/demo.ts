// In-memory stand-in for the Worker, for `?demo` and for `vite dev` without a Worker.
// What is sent goes through the same rules as in the offline panel, so the screens behave, and reaches no device.
import {
  changed,
  invitationCode,
  OWNER_GRANT,
  type ConnectionInput,
  type ConnectionView,
  type DeviceChange,
  type DeviceKeyCreated,
  type DeviceLink,
  type DeviceView,
  type DriverKind,
  type Grant,
  type GrantChange,
  type InvitationChange,
  type WornChange,
  type Invitation,
  type InvitationView,
  type MeChange,
  type PersonView,
  type ShockerOption,
  type Space,
  type UseView,
} from '@concurrent/core';
import { t } from '../ui/language';
import { ApiError, toDevice, type ApiClient, type LiveHandlers, type LiveLink } from './client';
import { HubDevice } from './hub-device';

const ME = 'you';
/** Somebody on one device. `grant` is theirs there, or null when they have none. */
type Here = Omit<PersonView, 'devices'> & Pick<PersonView['devices'][number], 'told' | 'takes'>;
const grant = (change: Partial<Grant>): Grant => ({
  ...OWNER_GRANT,
  sound: false,
  shock: false,
  maxDuration: 15,
  games: false,
  webhooks: false,
  ...change,
});
/** A device of this person, but for what is said. */
const sample = (is: Pick<DeviceView, 'id' | 'name' | 'kind' | 'spaceId'> & Partial<DeviceView>): DeviceView => ({
  owner: true,
  ownerName: t('Tú', 'You'),
  linked: false,
  ways: [],
  shocker: null,
  worn: true,
  warn: null,
  ownWarn: false,
  told: false,
  takes: null,
  paused: false,
  pausedUntil: null,
  online: null,
  lastUse: null,
  grant: OWNER_GRANT,
  ...is,
});
const me = (): Here => ({ userId: ME, name: t('Tú', 'You'), kind: 'owner', told: false, takes: null, reachable: false, grant: OWNER_GRANT });
const id = () => crypto.randomUUID();
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** What Vera did before the demo began. */
const before = (): UseView[] => [
  { id: 3, at: ago(12), who: 'member', name: 'Vera', app: null, mode: 'vibrate', intensity: 45, durationMs: 6200 },
  { id: 2, at: ago(14), who: 'member', name: 'Vera', app: null, mode: 'sound', intensity: 30, durationMs: 1000 },
  { id: 1, at: ago(26 * 60), who: 'owner', name: null, app: null, mode: 'vibrate', intensity: 20, durationMs: 3400 },
];

export class DemoClient implements ApiClient {
  readonly kind = 'demo';
  private spaces: Space[] = [
    { id: 'space-ines', name: 'Inés', ownerId: 'ines' },
    { id: 'space-yours', name: t('Mi espacio', 'My space'), ownerId: ME },
  ];
  private warn: number | null = null;
  private views: DeviceView[] = [
    sample({ id: 'band-ines', name: t('Banda', 'Band'), kind: 'pishock', spaceId: 'space-ines', owner: false, ownerName: 'Inés', grant: grant({ sound: true, maxIntensity: 60, games: true }) }),
    sample({ id: 'collar-yours', name: t('Collar', 'Collar'), kind: 'openshock', spaceId: 'space-yours' }),
  ];
  private byDevice = new Map<string, Here[]>([
    [
      'collar-yours',
      [
        me(),
        { userId: 'vera', name: 'Vera', kind: 'member', told: false, takes: null, reachable: false, grant: grant({ sound: true, maxIntensity: 55, games: true }) },
        { userId: 'leo', name: 'Leo', kind: 'member', told: false, takes: null, reachable: false, grant: null },
      ],
    ],
  ]);
  /** The general permission of each person, and the devices that do not follow it. */
  private readonly general = new Map<string, Grant>();
  private readonly ownGrants = new Set<string>(['collar-yours/vera']);
  private sent: InvitationView[] = [];
  private accounts: Array<ConnectionView & { spaceId: string }> = [];
  private readonly uses = new Map<string, DemoUses>([['collar-yours', new DemoUses(before())]]);
  private readonly hubs = new Map<string, HubDevice>();

  private view(deviceId: string) {
    const view = this.views.find((d) => d.id === deviceId);
    if (!view) throw new ApiError(404, 'device_not_found');
    if (view.pausedUntil && Date.parse(view.pausedUntil) <= Date.now()) Object.assign(view, { paused: false, pausedUntil: null });
    return view;
  }
  private usesOf(deviceId: string) {
    const uses = this.uses.get(deviceId) ?? new DemoUses();
    this.uses.set(deviceId, uses);
    return uses;
  }
  /** Its hub takes every order. The view is the one of this client, so every change counts there too. */
  private hub(deviceId: string) {
    const known = this.hubs.get(deviceId);
    if (known) return known;
    const hub: HubDevice = new HubDevice({ postMessage: (text) => void setTimeout(() => hub.answer(JSON.parse(text).order.n, true), 30) }, this.view(deviceId), this.usesOf(deviceId));
    this.hubs.set(deviceId, hub);
    return hub;
  }

  async me() {
    return { actor: { kind: 'member' as const, id: ME, expires: Date.now() + 86_400_000 }, spaces: this.spaces, warn: this.warn };
  }
  async updateMe({ warn }: MeChange) {
    this.warn = warn;
    for (const view of this.views) if (view.owner && !view.ownWarn) view.warn = warn;
    return this.me();
  }
  async createSpace(name: string) {
    const space = { id: id(), name, ownerId: ME };
    this.spaces.push(space);
    return space;
  }
  async devices() {
    return this.views.map((v) => toDevice(this.view(v.id)));
  }
  async device(deviceId: string) {
    return toDevice(this.view(deviceId));
  }
  async createDevice(spaceId: string, input: { name: string; kind: DriverKind }) {
    const view = sample({ id: id(), spaceId, ...input, warn: this.warn });
    this.views.push(view);
    this.byDevice.set(view.id, [me()]);
    return toDevice(view);
  }
  async updateDevice(deviceId: string, change: DeviceChange) {
    const view = this.view(deviceId);
    Object.assign(view, changed(view, change), 'ownWarn' in change && { warn: this.warn });
    this.hub(deviceId).recheck();
    return this.device(deviceId);
  }
  async deleteDevice(deviceId: string) {
    this.views = this.views.filter((d) => d.id !== deviceId);
  }
  /** The account is remembered but `linked` stays false: the demo never claims to reach a device. */
  async linkDevice(deviceId: string, link: DeviceLink) {
    for (const c of this.accounts) {
      c.deviceIds = c.deviceIds.filter((d) => d !== deviceId);
      if (c.id === link.connectionId) c.deviceIds.push(deviceId);
    }
    return this.device(deviceId);
  }
  async unlinkDevice(deviceId: string) {
    for (const c of this.accounts) c.deviceIds = c.deviceIds.filter((d) => d !== deviceId);
    return this.device(deviceId);
  }

  async history(deviceId: string) {
    return { uses: structuredClone(this.usesOf(deviceId).all), next: null };
  }
  async renameMember(spaceId: string, userId: string, name: string) {
    for (const v of this.views) if (v.spaceId === spaceId && v.owner) v.ownerName = name;
    for (const people of this.byDevice.values()) for (const p of people) if (p.userId === userId) p.name = name;
    return { spaceId, userId, name };
  }
  async updateGrant(deviceId: string, userId: string, next: Grant) {
    const person = this.byDevice.get(deviceId)?.find((m) => m.userId === userId);
    if (!person) throw new ApiError(404, 'member_not_found');
    this.ownGrants.add(`${deviceId}/${userId}`);
    return (person.grant = structuredClone(next));
  }
  async removeMember(_spaceId: string, userId: string) {
    for (const [device, people] of this.byDevice) this.byDevice.set(device, people.filter((p) => p.userId !== userId));
  }
  async people(spaceId: string) {
    const people = new Map<string, PersonView>();
    for (const { id: deviceId } of this.views.filter((v) => v.spaceId === spaceId))
      for (const { grant, told, takes, ...who } of structuredClone(this.byDevice.get(deviceId) ?? [])) {
        const person = people.get(who.userId) ?? { ...who, grant: this.general.get(who.userId) ?? null, devices: [] };
        people.set(who.userId, person);
        if (grant) person.devices.push({ deviceId, grant, own: this.ownGrants.has(`${deviceId}/${who.userId}`), told, takes });
      }
    return [...people.values()];
  }
  async links(spaceId: string) {
    return structuredClone(this.sent.filter((l) => this.views.some((v) => v.spaceId === spaceId && l.devices.includes(v.id))));
  }
  /** Its link opens nothing: there is nobody on the other side of a demo. */
  async inviteTo(_spaceId: string, { kind, name = '', grant: next, devices, own = {} }: Invitation) {
    const link: InvitationView = { id: id(), code: invitationCode(id().replaceAll('-', '').slice(0, 12)), kind, name: name || null, grant: next, devices, own };
    this.sent.unshift(link);
    return structuredClone(link);
  }
  async wear(_spaceId: string, { on = [], off = [] }: WornChange) {
    return Promise.all([...on.map((device) => this.updateDevice(device, { worn: true })), ...off.map((device) => this.updateDevice(device, { worn: false }))]);
  }
  async updateGeneral(_spaceId: string, userId: string, next: Grant) {
    this.general.set(userId, structuredClone(next));
    for (const [device, people] of this.byDevice)
      for (const person of people) if (person.userId === userId && person.grant && !this.ownGrants.has(`${device}/${userId}`)) person.grant = { ...structuredClone(next), ...(person.grant.paused && { paused: true }) };
    return structuredClone(next);
  }
  async pausePerson(userId: string, paused: boolean) {
    for (const people of this.byDevice.values()) for (const p of people) if (p.userId === userId && p.grant) p.grant = { ...p.grant, paused: paused || undefined };
  }
  async changeGrant(deviceId: string, userId: string, { own, paused }: GrantChange) {
    const person = this.byDevice.get(deviceId)?.find((m) => m.userId === userId);
    const next = own === false ? this.general.get(userId) : person?.grant;
    if (!person || !next) throw new ApiError(404, 'grant_not_found');
    if (own === false) this.ownGrants.delete(`${deviceId}/${userId}`);
    const held = paused ?? person.grant?.paused;
    return (person.grant = { ...structuredClone(next), paused: held || undefined });
  }
  async changeInvitation(_spaceId: string, invitationId: string, { grant: next, own = {} }: InvitationChange) {
    const link = this.sent.find((l) => l.id === invitationId);
    if (!link) throw new ApiError(404, 'invitation_not_found');
    return structuredClone(Object.assign(link, { grant: next, own }));
  }
  async pauseInvitation(_spaceId: string, invitationId: string, paused: boolean) {
    const link = this.sent.find((l) => l.id === invitationId);
    if (!link) throw new ApiError(404, 'invitation_not_found');
    const held = (one: Grant): Grant => ({ ...one, paused: paused || undefined });
    link.grant = held(link.grant);
    link.own = Object.fromEntries(Object.entries(link.own).map(([device, one]) => [device, held(one)]));
    return structuredClone(link);
  }
  async revokeInvitation(_spaceId: string, invitationId: string) {
    this.sent = this.sent.filter((l) => l.id !== invitationId);
  }
  async acceptInvitation(): Promise<string[]> {
    throw new ApiError(404, 'invitation_not_found');
  }

  /** No integration can reach a demo. */
  async consent(): Promise<never> {
    throw new ApiError(400, 'invalid_client');
  }
  async authorise(): Promise<never> {
    throw new ApiError(400, 'invalid_client');
  }
  async integrations() {
    return [];
  }
  async updateIntegration(): Promise<never> {
    throw new ApiError(404, 'integration_not_found');
  }
  async pauseIntegration(): Promise<never> {
    throw new ApiError(404, 'integration_not_found');
  }
  async revokeIntegration() {}

  async connections(spaceId: string) {
    return this.accounts.filter((c) => c.spaceId === spaceId).map(({ spaceId: _, ...view }) => structuredClone(view));
  }
  async createConnection(spaceId: string, { label, account }: ConnectionInput) {
    const view = { id: id(), kind: account.kind, label, server: (account.kind === 'openshock' && account.server) || null, hub: false, createdAt: new Date().toISOString(), deviceIds: [] };
    this.accounts.push({ ...view, spaceId });
    return structuredClone(view) as ConnectionView;
  }
  /** Only the USB of a computer sets one up, and nothing here has USB. */
  async makeHub(): Promise<never> {
    throw new ApiError(404, 'not_found');
  }
  async hubView(): Promise<never> {
    throw new ApiError(404, 'not_found');
  }
  async deleteConnection(_spaceId: string, connectionId: string) {
    this.accounts = this.accounts.filter((c) => c.id !== connectionId);
  }
  async shockers(_spaceId: string, connectionId: string): Promise<ShockerOption[]> {
    const pishock = this.accounts.find((c) => c.id === connectionId)?.kind === 'pishock';
    return [
      { remoteId: pishock ? 'shocker:1001' : '11111111-2222-4333-8444-555555555555', name: t('Aparato de muestra', 'Sample device'), shared: false, number: null, problem: null },
    ];
  }

  /** Only pairing a shocker over USB sends one, and nothing here has USB. */
  async sendCommand(): Promise<never> {
    throw new ApiError(409, 'no_cable');
  }
  async keys() {
    return [];
  }
  async revokeKey() {}
  async renewKey(): Promise<DeviceKeyCreated> {
    throw new ApiError(404, 'key_not_found');
  }
  async setRadio(): Promise<never> {
    throw new ApiError(409, 'no_cable');
  }
  async radio() {
    return null;
  }
  async pushKey() {
    return '';
  }
  async takePushes() {}
  async dropPushes() {}
  async deleteMe() {}
  async setTold(deviceId: string, userId: string, told: boolean) {
    for (const person of this.byDevice.get(deviceId) ?? []) if (person.userId === userId) person.told = told;
  }
  async answerTold() {}
  /** A key for the demo would open nothing. */
  async createKey(): Promise<DeviceKeyCreated> {
    throw new ApiError(403, 'mode_denied');
  }
  async stop(deviceId: string) {
    return this.hub(deviceId).stop();
  }
  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    return this.hub(deviceId).join(handlers);
  }
}

/** What was sent to one pretend device, newest first. Only the person in front of the demo sends anything. */
class DemoUses {
  constructor(readonly all: UseView[] = []) {}

  /** The same mode is the same use until it ends, as in the server. */
  sent(mode: UseView['mode'], intensity: number) {
    const [last] = this.all;
    if (last?.durationMs === null && last.mode === mode) return void (last.intensity = Math.max(last.intensity, intensity));
    this.ended();
    this.all.unshift({ id: (last?.id ?? 0) + 1, at: ago(0), who: 'owner', name: null, app: null, mode, intensity, durationMs: null });
  }
  ended() {
    const [last] = this.all;
    if (last?.durationMs === null) last.durationMs = Date.now() - Date.parse(last.at);
  }
}
