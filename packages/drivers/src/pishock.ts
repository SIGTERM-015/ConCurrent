import { z } from 'zod';
import type {
  Account,
  DeviceDriver,
  DriverCommand,
  DriverDependencies,
  DriverMode,
  DriverStatus,
  PulseTiming,
  ShockerOption,
} from '@concurrent/core';
import { Broker } from './broker.ts';
import { ProviderHttp, type NumberResult, type SendResult, type StatusTexts } from './http.ts';

export const PISHOCK_BASE_URL = 'https://api.pishock.com';
export const PISHOCK_BROKER_URL = 'https://broker.pishock.com/v2';
/** The API accepts 16 to 15000 ms per command. */
export const PISHOCK_TIMING: PulseTiming = { minMs: 16, pulseMs: 1000, renewMs: 1000, changeMs: 500 };
/** Through the broker a command replaces the one before it, so pulses overlap a little and leave no gaps. */
export const PISHOCK_LIVE_TIMING: PulseTiming = { ...PISHOCK_TIMING, renewMs: 800, changeMs: 80 };
/** A hub may ignore anything shorter that comes through the broker. */
const BROKER_MIN_MS = 100;
/** How often to try a broker that is down again, and to read the limits set in PiShock again. */
const LOOK_MS = 30_000;
/** A stop that the broker has not answered by now also goes over HTTP. */
const STOP_ANSWER_MS = 250;
const MAX_MS = 15_000;
/** A shocker that hears nothing falls asleep. This is how often OpenShock's hubs speak to theirs, and for how long. */
export const SILENCE_MS = 60_000;
export const NUDGE_MS = 300;

type PiShockAccount = Extract<Account, { kind: 'pishock' }>;
const OPERATION: Record<DriverMode, 0 | 1 | 2> = { shock: 0, vibrate: 1, sound: 2 };
const LETTER: Record<DriverMode, 's' | 'v' | 'b'> = { shock: 's', vibrate: 'v', sound: 'b' };
const TEXTS: StatusTexts = {
  refusals: {
    403: 'permission denied',
    405: 'share does not allow this mode',
    410: 'share is locked',
    412: 'intensity is above the limit set in PiShock',
    416: 'duration is above the limit set in PiShock',
    503: 'shocker or share is paused',
  },
  failures: { 406: 'hub needs V3 firmware' },
};

const Owned = z.array(z.object({ ShockerId: z.int(), Name: z.string(), IsV3: z.boolean(), Paused: z.boolean().optional() }));
const Shared = z.array(
  z.object({
    ShareCode: z.string(),
    Id: z.int().optional(),
    Name: z.string(),
    OwnedBy: z.string(),
    IsV3: z.boolean(),
    Paused: z.boolean(),
    SharePaused: z.boolean(),
    Locked: z.boolean(),
  }),
);

const limits = {
  IsV3: z.boolean(),
  Paused: z.boolean().default(false),
  CanShock: z.boolean().default(true),
  CanVibrate: z.boolean().default(true),
  CanBeep: z.boolean().default(true),
  MaxIntensity: z.int().default(100),
  MaxDuration: z.int().default(MAX_MS),
};
const OwnedRoute = z.array(z.object({ ShockerId: z.int(), HubId: z.int(), ...limits }));
const SharedRoute = z.array(
  z.object({ ShareCode: z.string(), Id: z.int(), ClientId: z.int(), SharePaused: z.boolean(), Locked: z.boolean(), ...limits }),
);
const AccountInfo = z.object({ UserId: z.int() });
/** Where the broker finds a shocker, and which commands it may carry there. */
type Route = { target: string; id: number; log: object; allows(command: DriverCommand, durationMs: number): boolean };

const http = (account: PiShockAccount, deps: DriverDependencies) =>
  new ProviderHttp(
    'PiShock',
    PISHOCK_BASE_URL,
    // The username goes in the UserId header: with an API key that is what working clients send.
    { 'X-PiShock-Api-Key': account.apiKey, 'X-PiShock-UserId': account.username },
    TEXTS,
    deps,
  );

export class PiShockDriver implements DeviceDriver {
  readonly kind = 'pishock' as const;
  readonly #http: ProviderHttp;
  readonly #path: string;
  readonly #brokerUrl: string;
  #live: { broker: Broker; route: Route } | null = null;
  #opening: Promise<void> | null = null;
  #nextLookAt = 0;
  /** The last command asked for, stops included. */
  #latest = 0;
  /** When the shocker last heard something from here. */
  #heardAt = -Infinity;

  constructor(account: PiShockAccount, private readonly remoteId: string, deps: DriverDependencies = {}) {
    const [type, id] = remoteId.split(':');
    if (!id || (type !== 'shocker' && type !== 'share')) throw new Error('Invalid PiShock remote id');
    this.#http = http(account, deps);
    this.#path = `/Shockers/${type === 'share' ? 'OperateByShare' : 'OperateById'}/${encodeURIComponent(id)}`;
    // Another address for the API moves the broker too, so that a test or a local server never reaches the real one.
    const url = deps.baseUrl === undefined ? PISHOCK_BROKER_URL : `${deps.baseUrl.replace(/\/+$/, '')}/v2`;
    this.#brokerUrl = `${url}?${new URLSearchParams({ Username: account.username, ApiKey: account.apiKey })}`;
  }

  get timing(): PulseTiming {
    return this.#live?.broker.open ? PISHOCK_LIVE_TIMING : PISHOCK_TIMING;
  }

  /** Commands do not wait for this. They go over HTTP until the broker is ready. */
  #prepare() {
    if (this.#opening || Date.now() < this.#nextLookAt) return;
    this.#nextLookAt = Date.now() + LOOK_MS;
    this.#opening = (async () => {
      const route = await this.#findRoute();
      const current = this.#live?.broker.open ? this.#live.broker : null;
      if (!route) current?.close();
      const broker = route && (current ?? (await Broker.connect(this.#http.fetch, this.#brokerUrl)));
      this.#live = broker && { broker, route };
      this.#opening = null;
    })();
  }

  async #findRoute(): Promise<Route | null> {
    const [type, id = ''] = this.remoteId.split(':');
    const [user, found] = await Promise.all([
      this.#http.get('/Account', (json) => AccountInfo.parse(json).UserId),
      type === 'share'
        ? this.#http.get('/Share/GetShared', (json) => {
            const share = SharedRoute.parse(json).find((s) => s.ShareCode === id);
            return share && { ...share, target: `c${share.ClientId}-sops-${id}`, Paused: share.Paused || share.SharePaused || share.Locked };
          })
        : this.#http.get('/Shockers', (json) => {
            const own = OwnedRoute.parse(json).find((s) => s.ShockerId === Number(id));
            return own && { ...own, target: `c${own.HubId}-ops`, Id: own.ShockerId };
          }),
    ]);
    if (!user.ok || !found.ok || !found.data) return null;
    const shocker = found.data;
    const can = { shock: shocker.CanShock, vibrate: shocker.CanVibrate, sound: shocker.CanBeep };
    // The unit is not documented. No limit is under 16 ms, so a number that low means seconds.
    const maxMs = shocker.MaxDuration < PISHOCK_TIMING.minMs ? shocker.MaxDuration * 1000 : shocker.MaxDuration;
    return {
      target: shocker.target,
      id: shocker.Id,
      log: { u: user.data, ty: type === 'share' ? 'sc' : 'api', w: false, h: false, o: 'ConCurrent' },
      allows: ({ mode, intensity }, durationMs) =>
        shocker.IsV3 && !shocker.Paused && can[mode] && intensity <= shocker.MaxIntensity && durationMs <= maxMs,
    };
  }

  /** `r` makes the hub replace what it is doing. */
  async #publish(m: 's' | 'v' | 'b' | 'e', i: number, d: number, r = true): Promise<boolean> {
    if (!this.#live) return false;
    const { broker, route } = this.#live;
    this.#heardAt = Date.now();
    return broker.publish(route.target, { id: route.id, m, i, d, r, l: route.log });
  }

  #operate(Operation: 0 | 1 | 2, Intensity: number, Duration: number): Promise<SendResult> {
    this.#heardAt = Date.now();
    return this.#http.post(this.#path, {
      AgentName: 'ConCurrent',
      Operation,
      Intensity,
      Duration,
      IntensityAsPercentage: false,
    });
  }

  async send(command: DriverCommand): Promise<SendResult> {
    const duration = Math.min(Math.floor(command.durationMs), MAX_MS);
    if (duration < PISHOCK_TIMING.minMs) return { ok: false, error: `PiShock needs at least ${PISHOCK_TIMING.minMs} ms` };
    const turn = ++this.#latest;
    // The broker does not report the limits set in PiShock. HTTP refuses such a command and says why.
    const refused = this.#live !== null && !this.#live.route.allows(command, duration);
    const published = !refused && duration >= BROKER_MIN_MS && this.#live?.broker.open === true;
    if (published && (await this.#publish(LETTER[command.mode], command.intensity, duration))) {
      this.#prepare();
      return { ok: true };
    }
    if (turn !== this.#latest) return { ok: false, error: 'PiShock was told to stop' };
    const operated = this.#operate(OPERATION[command.mode], command.intensity, duration);
    this.#prepare();
    const result = await operated;
    // The limits known here are old. The next connection reads them again.
    if (refused && result.ok) this.#live?.broker.close();
    // What the broker did not answer may have reached the hub.
    return published && !result.ok ? { ...result, unsure: true } : result;
  }

  /**
   * The broker has a command that ends an output. The HTTP API has not: a vibration at 0 is the closest it accepts,
   * and nobody documents that it cuts a running pulse. What bounds the output is that pulses are short.
   */
  async stop(): Promise<SendResult> {
    const turn = ++this.#latest;
    const ended = this.#publish('e', 0, 0);
    const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), STOP_ANSWER_MS));
    if (await Promise.race([ended, late])) return { ok: true };
    const operated = this.#operate(OPERATION.vibrate, 0, PISHOCK_TIMING.minMs);
    this.#prepare();
    void this.#opening?.then(() => (turn === this.#latest ? this.#publish('e', 0, 0) : false));
    const result = await operated;
    if (!result.ok && (await ended)) return { ok: true };
    if (!result.ok && result.error.includes('HTTP 405'))
      return { ok: false, error: 'PiShock share must allow vibration, because stopping uses it (HTTP 405)' };
    return result;
  }

  /** Without this the first command after a pause goes the slow way, and the hold stutters when it changes over. */
  warm() {
    void this.#live?.broker.ping();
    this.#prepare();
  }

  /** A vibration at 0, as OpenShock's hubs do. It replaces nothing, because another app may be using the shocker. */
  keepAwake() {
    this.warm();
    const nudge: DriverCommand = { mode: 'vibrate', intensity: 0, durationMs: NUDGE_MS };
    if (Date.now() - this.#heardAt < SILENCE_MS || !this.#live?.broker.open || !this.#live.route.allows(nudge, NUDGE_MS)) return;
    void this.#publish('v', 0, NUDGE_MS, false);
  }

  /** The HTTP API does not say whether a hub is connected. */
  async status(): Promise<DriverStatus> {
    return { online: null };
  }
}

/** The number of the shocker in its hub. */
export async function piShockNumber(account: PiShockAccount, remoteId: string, deps: DriverDependencies = {}): Promise<NumberResult> {
  const [type, id] = remoteId.split(':');
  if (type === 'shocker') return { ok: true, number: Number(id) };
  const found = await http(account, deps).get('/Share/GetShared', (json) => SharedRoute.parse(json).find((s) => s.ShareCode === id)?.Id);
  return found.ok ? { ok: true, number: found.data ?? null } : found;
}

export async function listPiShockShockers(
  account: PiShockAccount,
  deps: DriverDependencies = {},
): Promise<{ ok: true; shockers: ShockerOption[] } | { ok: false; error: string }> {
  const api = http(account, deps);
  const [owned, shared] = await Promise.all([
    api.get('/Shockers', (json) => Owned.parse(json)),
    api.get('/Share/GetShared', (json) => Shared.parse(json)),
  ]);
  // An account with no shocker of its own answers 404 here, so its shares decide.
  if (!owned.ok && !(owned.error.includes('HTTP 404') && shared.ok)) return owned;
  if (!shared.ok) return shared;
  const problem = (v3: boolean, paused: boolean): ShockerOption['problem'] => (!v3 ? 'old_firmware' : paused ? 'paused' : null);
  return {
    ok: true,
    shockers: [
      ...(owned.ok ? owned.data : []).map((s) => ({
        remoteId: `shocker:${s.ShockerId}`,
        name: s.Name,
        shared: false,
        number: s.ShockerId,
        problem: problem(s.IsV3, s.Paused === true),
      })),
      ...shared.data.map((s) => ({
        remoteId: `share:${s.ShareCode}`,
        name: `${s.Name} (${s.OwnedBy})`,
        shared: true,
        number: s.Id ?? null,
        problem: problem(s.IsV3, s.Paused || s.SharePaused || s.Locked),
      })),
    ],
  };
}
