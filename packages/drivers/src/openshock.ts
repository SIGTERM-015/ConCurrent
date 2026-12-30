import { z } from 'zod';
import type {
  Account,
  DeviceDriver,
  DriverCommand,
  DriverDependencies,
  DriverMode,
  DriverResult,
  DriverStatus,
  PulseTiming,
  RadioView,
  ShockerModel,
  ShockerOption,
} from '@concurrent/core';
import { guarded } from './guarded.ts';
import { ProviderHttp, type NumberResult, type SendResult } from './http.ts';

export const OPENSHOCK_BASE_URL = 'https://api.openshock.app';
/**
 * The API accepts 300 to 65535 ms and 120 requests per minute per user, with stops counted in.
 * One pulse every 1.2 s uses 50 of them. Changing level all the time uses 100.
 */
export const OPENSHOCK_TIMING: PulseTiming = { minMs: 300, pulseMs: 1200, renewMs: 1200, changeMs: 600 };
const MAX_MS = 65_535;
/** For both requests together: whoever reads a device waits for it. */
const STATUS_MS = 3000;

type OpenShockAccount = Extract<Account, { kind: 'openshock' }>;
const TYPE: Record<DriverMode, 'Shock' | 'Vibrate' | 'Sound'> = { shock: 'Shock', vibrate: 'Vibrate', sound: 'Sound' };

/** The number by radio is only in the ones of the account itself, not in those that others share. */
const Item = z.object({ id: z.uuid(), name: z.string(), isPaused: z.boolean(), rfId: z.int().min(0).optional() });
const Hubs = z.array(z.object({ name: z.string(), shockers: z.array(Item) }));
const Own = z.object({ data: Hubs });
const Shared = z.object({ data: z.array(z.object({ name: z.string(), devices: Hubs })) });
const Shocker = z.object({ data: z.object({ device: z.uuid() }) });
/** What `GET /1` says, to anybody. */
const Greeting = z.object({ message: z.literal('OpenShock') });
const Radio = z.object({ data: z.object({ rfId: z.int().min(0).max(65_535), model: z.string() }) });
/** The API and the hubs do not spell them the same. */
const MODELS: Record<string, ShockerModel> = {
  CaiXianlin: 'caixianlin',
  PetTrainer: 'petrainer',
  Petrainer998DR: 'petrainer998dr',
  WellturnT330: 'wellturnt330',
  D80: 'd80',
};

/** Somebody's own server gets everything of its account, and nobody else does. `limit` is for requests that belong together. */
const http = ({ apiToken, server }: Partial<OpenShockAccount>, { baseUrl = OPENSHOCK_BASE_URL, fetch: ask = fetch }: DriverDependencies, limit?: AbortSignal) =>
  new ProviderHttp(
    'OpenShock',
    server ?? baseUrl,
    apiToken === undefined ? {} : { 'Open-Shock-Token': apiToken },
    // Its limiter has no queue, and gives requests back every 10 seconds.
    { refusals: { 403: 'token lacks the permission to use shockers', 412: 'shocker is paused' }, limited: true },
    { fetch: guarded((input, init) => ask(input, init), limit) },
  );

export class OpenShockDriver implements DeviceDriver {
  readonly kind = 'openshock' as const;
  readonly timing = OPENSHOCK_TIMING;
  readonly #http: ProviderHttp;
  readonly #id: string;

  constructor(private readonly account: OpenShockAccount, remoteId: string, private readonly deps: DriverDependencies = {}) {
    this.#id = z.uuid().parse(remoteId);
    this.#http = http(account, deps);
  }

  #control(type: 'Stop' | 'Shock' | 'Vibrate' | 'Sound', intensity: number, duration: number, exclusive: boolean) {
    return this.#http.post('/2/shockers/control', {
      shocks: [{ id: this.#id, type, intensity, duration, exclusive }],
      customName: 'ConCurrent',
    });
  }

  async send(command: DriverCommand): Promise<SendResult> {
    const duration = Math.min(Math.floor(command.durationMs), MAX_MS);
    if (duration < this.timing.minMs) return { ok: false, error: `OpenShock needs at least ${this.timing.minMs} ms` };
    return this.#control(TYPE[command.mode], command.intensity, duration, false);
  }

  /** `exclusive` makes the stop override live control from other apps too. */
  stop(): Promise<SendResult> {
    return this.#control('Stop', 0, this.timing.minMs, true);
  }

  /** Every command is one HTTP request, so there is nothing to open. The hub keeps its shockers awake by itself. */
  warm() {}

  /** The gateway lookup answers 404 while the hub is offline. Shared shockers cannot be looked up by id. */
  async status(): Promise<DriverStatus> {
    const api = http(this.account, this.deps, AbortSignal.timeout(STATUS_MS));
    const shocker = await api.get(`/1/shockers/${this.#id}`, (json) => Shocker.parse(json));
    if (!shocker.ok) return { online: null };
    const gateway = await api.get(`/2/devices/${shocker.data.data.device}/lcg`, () => true);
    return { online: gateway.ok ? true : gateway.error.includes('HTTP 404') ? false : null };
  }
}

/** Asks an address that somebody typed whether it is an OpenShock server, before any token goes there. */
export async function greetOpenShock(server: string, deps: DriverDependencies = {}): Promise<DriverResult> {
  const greeting = await http({ server }, deps).get('/1', (json) => Greeting.parse(json));
  return greeting.ok ? { ok: true } : { ok: false, error: greeting.error.includes('did not answer') ? greeting.error : 'OpenShock is not at this address' };
}

/** Only the owner of a shocker is told. Null for a share, for a model we do not know, and when the API does not say. */
export async function openShockRadio(account: OpenShockAccount, remoteId: string, deps: DriverDependencies = {}): Promise<RadioView['radio']> {
  const found = await http(account, deps).get(`/1/shockers/${z.uuid().parse(remoteId)}`, (json) => Radio.parse(json).data);
  const model = found.ok ? MODELS[found.data.model] : undefined;
  return found.ok && model ? { shocker: found.data.rfId, model } : null;
}

/** The number by radio, also of a model that we do not know. OpenShock answers 404 for one that somebody shares. */
export async function openShockNumber(account: OpenShockAccount, remoteId: string, deps: DriverDependencies = {}): Promise<NumberResult> {
  const found = await http(account, deps).get(`/1/shockers/${z.uuid().parse(remoteId)}`, (json) => Radio.parse(json).data.rfId);
  if (found.ok) return { ok: true, number: found.data };
  return found.error.includes('HTTP 404') ? { ok: true, number: null } : found;
}

export async function listOpenShockShockers(
  account: OpenShockAccount,
  deps: DriverDependencies = {},
): Promise<{ ok: true; shockers: ShockerOption[] } | { ok: false; error: string }> {
  const api = http(account, deps);
  const [own, shared] = await Promise.all([
    api.get('/1/shockers/own', (json) => Own.parse(json)),
    api.get('/1/shockers/shared', (json) => Shared.parse(json)),
  ]);
  if (!own.ok) return own;
  if (!shared.ok) return shared;
  const options = (hubs: z.infer<typeof Hubs>, owner?: string) =>
    hubs.flatMap((hub) =>
      hub.shockers.map((s) => ({
        remoteId: s.id,
        name: owner === undefined ? s.name : `${s.name} (${owner})`,
        shared: owner !== undefined,
        number: s.rfId ?? null,
        problem: s.isPaused ? ('paused' as const) : null,
      })),
    );
  return { ok: true, shockers: [...options(own.data.data), ...shared.data.data.flatMap((o) => options(o.devices, o.name))] };
}
