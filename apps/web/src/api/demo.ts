// In-memory stand-in for the Worker, for `?demo` and for `vite dev` without a Worker.
// It keeps the same rules (grant, cap, heartbeat) so the screens behave, and reaches no device.
import {
  checkCommand,
  effectiveLevel,
  HEARTBEAT_MS,
  WARNING,
  warningLevel,
  type Command,
  type ConnectionInput,
  type ConnectionView,
  type DeviceKeyCreated,
  type DeviceLink,
  type DeviceMemberView,
  type DeviceView,
  type DriverKind,
  type Grant,
  type InvitationView,
  type LiveMessage,
  type ShockerOption,
  type Space,
  type StateFrame,
  type UseView,
} from '@concurrent/core';
import { t } from '../ui/language';
import { ApiError, toDevice, type ApiClient, type DeviceChange, type InvitationInput, type LiveHandlers, type LiveLink } from './client';

const ME = 'tu';
const OWNER_GRANT: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 100,
  maxDuration: null,
  cooldown: 0,
  games: true,
  webhooks: true,
};
const grant = (change: Partial<Grant>): Grant => ({
  ...OWNER_GRANT,
  sound: false,
  shock: false,
  maxDuration: 15,
  games: false,
  webhooks: false,
  ...change,
});
const quiet = (): StateFrame => ({
  type: 'state',
  simulated: true,
  mode: null,
  requestedLevel: 0,
  acknowledgedLevel: 0,
  lastAckAt: null,
  stopUnconfirmed: false,
  busy: false,
  warning: false,
});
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
  /** Every one-shot that was accepted, after the grant check. */
  readonly commandLog: Array<{ deviceId: string; command: Command }> = [];
  private spaces: Space[] = [
    { id: 'espacio-ines', name: 'Inés', ownerId: 'ines' },
    { id: 'espacio-tuyo', name: t('Mi espacio', 'My space'), ownerId: ME },
  ];
  private views: DeviceView[] = [
    {
      id: 'banda-ines',
      name: t('Banda', 'Band'),
      kind: 'pishock',
      spaceId: 'espacio-ines',
      owner: false,
      ownerName: 'Inés',
      linked: false,
      worn: true,
      warn: null,
      told: false,
      takes: null,
      paused: false,
      pausedUntil: null,
      online: null,
      lastUse: null,
      grant: grant({ sound: true, maxIntensity: 60, games: true }),
    },
    {
      id: 'collar-tuyo',
      name: t('Collar', 'Collar'),
      kind: 'openshock',
      spaceId: 'espacio-tuyo',
      owner: true,
      ownerName: t('Tú', 'You'),
      linked: false,
      worn: true,
      warn: null,
      told: false,
      takes: null,
      paused: false,
      pausedUntil: null,
      online: null,
      lastUse: null,
      grant: OWNER_GRANT,
    },
  ];
  private people = new Map<string, DeviceMemberView[]>([
    [
      'collar-tuyo',
      [
        { userId: ME, name: t('Tú', 'You'), kind: 'owner', told: false, takes: null, reachable: false, grant: OWNER_GRANT },
        { userId: 'vera', name: 'Vera', kind: 'member', told: false, takes: null, reachable: false, grant: grant({ sound: true, maxIntensity: 55, games: true }) },
        { userId: 'leo', name: 'Leo', kind: 'member', told: false, takes: null, reachable: false, grant: null },
      ],
    ],
  ]);
  private links: InvitationView[] = [];
  private accounts: Array<ConnectionView & { spaceId: string }> = [];
  private readonly outputs = new Map<string, DemoOutput>([['collar-tuyo', new DemoOutput(before())]]);

  private view(deviceId: string) {
    const view = this.views.find((d) => d.id === deviceId);
    if (!view) throw new ApiError(404, 'device_not_found');
    if (view.pausedUntil && Date.parse(view.pausedUntil) <= Date.now()) Object.assign(view, { paused: false, pausedUntil: null });
    return view;
  }
  private output(deviceId: string) {
    let output = this.outputs.get(deviceId);
    if (!output) this.outputs.set(deviceId, (output = new DemoOutput()));
    return output;
  }

  async me() {
    return { actor: { kind: 'member' as const, id: ME, expires: Date.now() + 86_400_000 }, spaces: this.spaces };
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
    const view: DeviceView = { id: id(), spaceId, ...input, owner: true, ownerName: t('Tú', 'You'), linked: false, worn: true, warn: null, told: false, takes: null, paused: false, pausedUntil: null, online: null, lastUse: null, grant: OWNER_GRANT };
    this.views.push(view);
    this.people.set(view.id, [{ userId: ME, name: t('Tú', 'You'), kind: 'owner', told: false, takes: null, reachable: false, grant: OWNER_GRANT }]);
    return toDevice(view);
  }
  async updateDevice(deviceId: string, change: DeviceChange) {
    const view = this.view(deviceId);
    if ('pausedUntil' in change) Object.assign(view, { paused: true, ...change });
    else if ('paused' in change || ('worn' in change && !change.worn && view.pausedUntil)) Object.assign(view, { paused: false, pausedUntil: null }, change);
    else Object.assign(view, change);
    if (!view.worn) this.output(deviceId).end();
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
    return { uses: structuredClone(this.output(deviceId).uses), next: null };
  }
  async members(deviceId: string) {
    return structuredClone(this.people.get(deviceId) ?? []);
  }
  async renameMember(spaceId: string, userId: string, name: string) {
    for (const v of this.views) if (v.spaceId === spaceId && v.owner) v.ownerName = name;
    for (const people of this.people.values()) for (const p of people) if (p.userId === userId) p.name = name;
    return { spaceId, userId, name };
  }
  async updateGrant(deviceId: string, userId: string, next: Grant) {
    const person = this.people.get(deviceId)?.find((m) => m.userId === userId);
    if (!person) throw new ApiError(404, 'member_not_found');
    return (person.grant = structuredClone(next));
  }
  async removeMember(_spaceId: string, userId: string) {
    for (const [device, people] of this.people) this.people.set(device, people.filter((p) => p.userId !== userId));
  }
  async invitations(deviceId: string) {
    return structuredClone(this.links.filter((l) => l.devices.includes(deviceId)));
  }
  /** Its link opens nothing: there is nobody on the other side of a demo. */
  async invite(deviceId: string, { kind, name = '', grant: next }: InvitationInput) {
    const link: InvitationView = { id: id(), kind, name: name || null, grant: next, devices: [deviceId] };
    this.links.unshift(link);
    return structuredClone(link);
  }
  async updateInvitation(_spaceId: string, invitationId: string, next: Grant) {
    const link = this.links.find((l) => l.id === invitationId);
    if (!link) throw new ApiError(404, 'invitation_not_found');
    link.grant = structuredClone(next);
    return structuredClone(link);
  }
  async revokeInvitation(_spaceId: string, invitationId: string) {
    this.links = this.links.filter((l) => l.id !== invitationId);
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
  async revokeIntegration() {}

  async connections(spaceId: string) {
    return this.accounts.filter((c) => c.spaceId === spaceId).map(({ spaceId: _, ...view }) => structuredClone(view));
  }
  async createConnection(spaceId: string, { label, account }: ConnectionInput) {
    const view = { id: id(), kind: account.kind, label, createdAt: new Date().toISOString(), deviceIds: [] };
    this.accounts.push({ ...view, spaceId });
    return structuredClone(view) as ConnectionView;
  }
  async deleteConnection(_spaceId: string, connectionId: string) {
    this.accounts = this.accounts.filter((c) => c.id !== connectionId);
  }
  async shockers(_spaceId: string, connectionId: string): Promise<ShockerOption[]> {
    const pishock = this.accounts.find((c) => c.id === connectionId)?.kind === 'pishock';
    return [
      { remoteId: pishock ? 'shocker:1001' : '11111111-2222-4333-8444-555555555555', name: t('Aparato de muestra', 'Sample device'), shared: false, problem: null },
    ];
  }

  async sendCommand(deviceId: string, command: Command) {
    const view = this.view(deviceId);
    const check = checkCommand(view, command, Date.now(), null);
    if (!check.allowed) throw new ApiError(403, check.reason);
    const { clamped } = check;
    if (clamped.mode === 'stop') return this.stop(deviceId);
    this.commandLog.push({ deviceId, command: clamped });
    return this.output(deviceId).run(clamped.mode, clamped.intensity, clamped.durationMs);
  }
  async keys() {
    return [];
  }
  async revokeKey() {}
  async pushKey() {
    return '';
  }
  async takePushes() {}
  async dropPushes() {}
  async deleteMe() {}
  async setTold(deviceId: string, userId: string, told: boolean) {
    for (const person of this.people.get(deviceId) ?? []) if (person.userId === userId) person.told = told;
  }
  async answerTold() {}
  /** A key for the demo would open nothing. */
  async createKey(): Promise<DeviceKeyCreated> {
    throw new ApiError(403, 'mode_denied');
  }
  async stop(deviceId: string) {
    return this.output(deviceId).end();
  }
  live(deviceId: string, handlers: LiveHandlers): LiveLink {
    return this.output(deviceId).join(this.view(deviceId), handlers);
  }
}

/** What one pretend device is doing, and who is watching. */
class DemoOutput {
  private frame = quiet();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private watchers = new Set<LiveHandlers>();
  private warnedAt = -Infinity;
  /** Only the person in front of the demo sends anything. */
  constructor(readonly uses: UseView[] = []) {}

  private publish(change: Partial<StateFrame>) {
    this.frame = { ...this.frame, ...change, lastAckAt: Date.now() };
    for (const w of [...this.watchers]) w.onFrame(this.frame);
    return this.frame;
  }
  run(mode: UseView['mode'], level: number, ms: number) {
    clearTimeout(this.timer);
    const [last] = this.uses;
    if (level > 0 && this.frame.mode === mode && last?.durationMs === null) last.intensity = Math.max(last.intensity, level);
    else if (level > 0) {
      this.close();
      this.uses.unshift({ id: (last?.id ?? 0) + 1, at: ago(0), who: 'owner', name: null, app: null, mode, intensity: level, durationMs: null });
    }
    this.timer = setTimeout(() => this.end(), ms);
    return this.publish({ mode, requestedLevel: level, acknowledgedLevel: level, warning: false });
  }
  private close() {
    const [last] = this.uses;
    if (last?.durationMs === null) last.durationMs = Date.now() - Date.parse(last.at);
  }
  end() {
    clearTimeout(this.timer);
    this.close();
    return this.publish({ mode: null, requestedLevel: 0, acknowledgedLevel: 0, warning: false });
  }
  join(view: DeviceView, handlers: LiveHandlers): LiveLink {
    this.watchers.add(handlers);
    const later = (fn: () => void) => setTimeout(() => this.watchers.has(handlers) && fn(), 30);
    later(() => handlers.onFrame(this.frame));
    /** What is held: when it began, after its warning, when it is over by itself, and the newest level. */
    let held: { from: number; to: number; play: () => void } | null = null;
    const begin = (mode: UseView['mode'], level: number, { warn, forMs = Infinity }: { warn?: number; forMs?: number }) => {
      const now = Date.now();
      const warned = mode === 'shock' && level > 0 && warningLevel(view, warn, now - this.warnedAt) !== null;
      const from = warned ? now + WARNING.leadMs : now;
      const mine = (held = { from, to: from + forMs, play: () => {} });
      if (!warned) return mine;
      this.warnedAt = from;
      later(() => this.publish({ mode, requestedLevel: 0, acknowledgedLevel: 0, warning: true }));
      setTimeout(() => held === mine && mine.play(), WARNING.leadMs);
      return mine;
    };
    return {
      send: (message: LiveMessage) => {
        if (!this.watchers.has(handlers)) return false;
        if (message.type === 'release') {
          held = null;
          later(() => this.end());
        }
        if (message.type === 'hold') {
          const { mode, level } = message;
          const check = checkCommand(view, { mode, intensity: level, durationMs: HEARTBEAT_MS }, Date.now(), null);
          const sent = check.allowed && check.clamped.mode !== 'stop' ? check.clamped.intensity : 0;
          const at = Date.now();
          const now = held ?? begin(mode, sent, message);
          now.play = () => {
            const left = now.to - Date.now();
            if (left <= 0) this.end();
            else this.run(mode, effectiveLevel({ requestedLevel: sent, lastHeartbeatAt: at }, Date.now()), Math.min(HEARTBEAT_MS, left));
          };
          // During a warning every message is still answered.
          later(() => (Date.now() < now.from ? this.publish({}) : held === now && now.play()));
        }
        return true;
      },
      close: () => {
        if (this.watchers.delete(handlers) && this.frame.requestedLevel > 0) this.end();
      },
    };
  }
}
