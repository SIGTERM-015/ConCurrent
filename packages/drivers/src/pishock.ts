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

export const PISHOCK_BASE_URL = 'https://api.pishock.com';
/** The API accepts 16 to 15000 ms per command. */
export const PISHOCK_TIMING: PulseTiming = { minMs: 16, pulseMs: 1000, renewMs: 1000 };
const MAX_MS = 15_000;

type PiShockAccount = Extract<Account, { kind: 'pishock' }>;
const OPERATION: Record<DriverMode, 0 | 1 | 2> = { shock: 0, vibrate: 1, sound: 2 };
const TEXTS = {
  405: 'share does not allow this mode',
  406: 'hub needs V3 firmware',
  410: 'share is locked',
  412: 'intensity is above the limit set in PiShock',
  416: 'duration is above the limit set in PiShock',
  503: 'shocker or share is paused',
};

const Owned = z.array(z.object({ ShockerId: z.int(), Name: z.string(), IsV3: z.boolean(), Paused: z.boolean().optional() }));
const Shared = z.array(
  z.object({
    ShareCode: z.string(),
    Name: z.string(),
    OwnedBy: z.string(),
    IsV3: z.boolean(),
    Paused: z.boolean(),
    SharePaused: z.boolean(),
    Locked: z.boolean(),
  }),
);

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
  readonly timing = PISHOCK_TIMING;
  readonly #http: ProviderHttp;
  readonly #path: string;

  constructor(account: PiShockAccount, remoteId: string, deps: DriverDependencies = {}) {
    const [type, id] = remoteId.split(':');
    if (!id || (type !== 'shocker' && type !== 'share')) throw new Error('Invalid PiShock remote id');
    this.#http = http(account, deps);
    this.#path = `/Shockers/${type === 'share' ? 'OperateByShare' : 'OperateById'}/${encodeURIComponent(id)}`;
  }

  #operate(Operation: 0 | 1 | 2, Intensity: number, Duration: number): Promise<DriverResult> {
    return this.#http.post(this.#path, {
      AgentName: 'ConCurrent',
      Operation,
      Intensity,
      Duration,
      IntensityAsPercentage: false,
    });
  }

  async send(command: DriverCommand): Promise<DriverResult> {
    const duration = Math.min(Math.floor(command.durationMs), MAX_MS);
    if (duration < this.timing.minMs) return { ok: false, error: `PiShock needs at least ${this.timing.minMs} ms` };
    return this.#operate(OPERATION[command.mode], command.intensity, duration);
  }

  /**
   * The HTTP API has no stop. This is the closest request it accepts, and nobody documents that it cuts a
   * running pulse. What bounds the output is that pulses are short and stop being renewed.
   */
  async stop(): Promise<DriverResult> {
    const result = await this.#operate(OPERATION.vibrate, 0, this.timing.minMs);
    if (!result.ok && result.error.includes('HTTP 405'))
      return { ok: false, error: 'PiShock share must allow vibration, because stopping uses it (HTTP 405)' };
    return result;
  }

  /** The HTTP API does not say whether a hub is connected. */
  async status(): Promise<DriverStatus> {
    return { online: null };
  }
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
        problem: problem(s.IsV3, s.Paused === true),
      })),
      ...shared.data.map((s) => ({
        remoteId: `share:${s.ShareCode}`,
        name: `${s.Name} (${s.OwnedBy})`,
        shared: true,
        problem: problem(s.IsV3, s.Paused || s.SharePaused || s.Locked),
      })),
    ],
  };
}
