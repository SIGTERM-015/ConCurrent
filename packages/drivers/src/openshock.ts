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
  ShockerOption,
} from '@concurrent/core';
import { ProviderHttp } from './http.ts';

export const OPENSHOCK_BASE_URL = 'https://api.openshock.app';
/**
 * The API accepts 300 to 65535 ms and 120 requests per minute per user, with stops counted in.
 * One pulse every 1.2 s uses 50 of them. Changing level all the time uses 100.
 */
export const OPENSHOCK_TIMING: PulseTiming = { minMs: 300, pulseMs: 1200, renewMs: 1200, changeMs: 600 };
const MAX_MS = 65_535;

type OpenShockAccount = Extract<Account, { kind: 'openshock' }>;
const TYPE: Record<DriverMode, 'Shock' | 'Vibrate' | 'Sound'> = { shock: 'Shock', vibrate: 'Vibrate', sound: 'Sound' };

const Item = z.object({ id: z.uuid(), name: z.string(), isPaused: z.boolean() });
const Hubs = z.array(z.object({ name: z.string(), shockers: z.array(Item) }));
const Own = z.object({ data: Hubs });
const Shared = z.object({ data: z.array(z.object({ name: z.string(), devices: Hubs })) });
const Shocker = z.object({ data: z.object({ device: z.uuid() }) });

const http = (account: OpenShockAccount, deps: DriverDependencies) =>
  new ProviderHttp(
    'OpenShock',
    OPENSHOCK_BASE_URL,
    { 'Open-Shock-Token': account.apiToken },
    { 403: 'token lacks the permission to use shockers', 412: 'shocker is paused' },
    deps,
  );

export class OpenShockDriver implements DeviceDriver {
  readonly kind = 'openshock' as const;
  readonly timing = OPENSHOCK_TIMING;
  readonly #http: ProviderHttp;
  readonly #id: string;

  constructor(account: OpenShockAccount, remoteId: string, deps: DriverDependencies = {}) {
    this.#id = z.uuid().parse(remoteId);
    this.#http = http(account, deps);
  }

  #control(type: 'Stop' | 'Shock' | 'Vibrate' | 'Sound', intensity: number, duration: number, exclusive: boolean) {
    return this.#http.post('/2/shockers/control', {
      shocks: [{ id: this.#id, type, intensity, duration, exclusive }],
      customName: 'ConCurrent',
    });
  }

  async send(command: DriverCommand): Promise<DriverResult> {
    const duration = Math.min(Math.floor(command.durationMs), MAX_MS);
    if (duration < this.timing.minMs) return { ok: false, error: `OpenShock needs at least ${this.timing.minMs} ms` };
    return this.#control(TYPE[command.mode], command.intensity, duration, false);
  }

  /** `exclusive` makes the stop override live control from other apps too. */
  stop(): Promise<DriverResult> {
    return this.#control('Stop', 0, this.timing.minMs, true);
  }

  /** Every command is one HTTP request, so there is nothing to open. The hub keeps its shockers awake by itself. */
  warm() {}

  /** The gateway lookup answers 404 while the hub is offline. Shared shockers cannot be looked up by id. */
  async status(): Promise<DriverStatus> {
    const shocker = await this.#http.get(`/1/shockers/${this.#id}`, (json) => Shocker.parse(json));
    if (!shocker.ok) return { online: null };
    const gateway = await this.#http.get(`/2/devices/${shocker.data.data.device}/lcg`, () => true);
    return { online: gateway.ok ? true : gateway.error.includes('HTTP 404') ? false : null };
  }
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
        problem: s.isPaused ? ('paused' as const) : null,
      })),
    );
  return { ok: true, shockers: [...options(own.data.data), ...shared.data.data.flatMap((o) => options(o.devices, o.name))] };
}
