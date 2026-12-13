import { z } from 'zod';
import { clampFloor, mapHttpError, mapNetworkError, normalizeBaseUrl } from './http.ts';
import type {
  DeviceDriver,
  DriverCommand,
  DriverDependencies,
  DriverMode,
  DriverResult,
  DriverStatus,
  FetchLike,
} from './types.ts';

export const DEFAULT_PISHOCK_BASE_URL = 'https://do.pishock.com';
export const DEFAULT_PISHOCK_LOG_NAME = 'ConCurrent';

/**
 * PiShock Legacy HTTP API limits from docs.pishock.com:
 * - Op: 0 = Shock, 1 = Vibrate, 2 = Beep
 * - Intensity: integer 0..100 (docs list 1..100 for shock/vibrate; 0 is used for safe no-op/stop)
 * - Duration: integer seconds 1..15 (legacy API docs: "An integer representing the number of seconds... Must be between 1 and 15")
 */
export const PISHOCK_MIN_INTENSITY = 0;
export const PISHOCK_MAX_INTENSITY = 100;
export const PISHOCK_MIN_DURATION_SEC = 1;
export const PISHOCK_MAX_DURATION_SEC = 15;

export const piShockConfigSchema = z.object({
  kind: z.literal('pishock'),
  username: z.string().min(1),
  apiKey: z.string().min(1),
  shareCode: z.string().min(1),
  logName: z.string().min(1).max(64).default(DEFAULT_PISHOCK_LOG_NAME),
  baseUrl: z.string().url().default(DEFAULT_PISHOCK_BASE_URL),
});

export type PiShockConfigInput = z.input<typeof piShockConfigSchema>;
export type PiShockConfig = z.output<typeof piShockConfigSchema>;

const PISHOCK_OP: Record<DriverMode, 0 | 1 | 2> = {
  shock: 0,
  vibrate: 1,
  sound: 2,
};

const PISHOCK_SUCCESS_BODIES = new Set([
  'Operation Succeeded.',
  'Operation Attempted.',
]);

const PISHOCK_BODY_ERRORS: ReadonlyArray<readonly [string, string]> = [
  ['Not Authorized.', 'PiShock authentication failed'],
  ['Unauthorized Attempt.', 'PiShock authentication failed'],
  ["This code doesn't exist.", 'PiShock share code not found'],
  ['This code doesn\u2019t exist.', 'PiShock share code not found'],
  [
    'This share code has already been used by somebody else.',
    'PiShock share code is already in use',
  ],
  ['Shocker is Paused', 'PiShock shocker is paused'],
  ['Device currently not connected.', 'PiShock device is offline'],
  ['Device in Use.', 'PiShock device is busy'],
  ['Shock not allowed.', 'PiShock share code disallows shock'],
  ['Vibrate not allowed.', 'PiShock share code disallows vibrate'],
  ['Beep not allowed.', 'PiShock share code disallows sound'],
  ['Unknown Op', 'PiShock rejected operation code'],
  ['Intensity must be between', 'PiShock rejected intensity out of range'],
  ['Duration must be between', 'PiShock rejected duration out of range'],
];

const piShockInfoSchema = z.object({
  online: z.boolean().optional(),
  paused: z.boolean().optional(),
  maxIntensity: z.number().optional(),
  maxDuration: z.number().optional(),
});

interface PiShockOperatePayload {
  Username: string;
  Apikey: string;
  Code: string;
  Name: string;
  Op: 0 | 1 | 2;
  Duration: number;
  Intensity?: number;
}

/**
 * Converts milliseconds to PiShock HTTP API integer seconds (1..15).
 * Always rounds down (floor) so the sent duration never exceeds the requested
 * duration. Requests below 1000 ms return null because the documented legacy
 * HTTP API only accepts integer seconds >= 1 and rounding up would exceed what
 * was requested.
 */
export function toPiShockDurationSeconds(durationMs: number): number | null {
  if (!Number.isFinite(durationMs) || durationMs < 1000) {
    return null;
  }
  const seconds = Math.floor(durationMs / 1000);
  if (seconds < PISHOCK_MIN_DURATION_SEC) {
    return null;
  }
  return Math.min(seconds, PISHOCK_MAX_DURATION_SEC);
}

function mapPiShockBody(body: string): DriverResult {
  const trimmed = body.trim();
  if (PISHOCK_SUCCESS_BODIES.has(trimmed)) {
    return { ok: true };
  }
  for (const [prefix, message] of PISHOCK_BODY_ERRORS) {
    if (trimmed.startsWith(prefix)) {
      return { ok: false, error: message };
    }
  }
  return { ok: false, error: 'PiShock returned an unexpected response' };
}

export class PiShockDriver implements DeviceDriver {
  readonly kind = 'pishock' as const;

  readonly #username: string;
  readonly #apiKey: string;
  readonly #shareCode: string;
  readonly #logName: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;

  constructor(config: PiShockConfigInput, deps: DriverDependencies = {}) {
    const parsed = piShockConfigSchema.parse(config);
    this.#username = parsed.username;
    this.#apiKey = parsed.apiKey;
    this.#shareCode = parsed.shareCode;
    this.#logName = parsed.logName;
    this.#baseUrl = normalizeBaseUrl(parsed.baseUrl);
    this.#fetch = deps.fetch ?? ((input, init) => fetch(input, init));
  }

  #secrets(): readonly string[] {
    return [this.#apiKey, this.#shareCode, this.#username];
  }

  async send(cmd: DriverCommand): Promise<DriverResult> {
    const durationSec = toPiShockDurationSeconds(cmd.durationMs);
    if (durationSec === null) {
      return {
        ok: false,
        error: 'PiShock HTTP API requires a duration of at least 1000 ms (1 second)',
      };
    }

    const intensity = clampFloor(
      cmd.intensity,
      PISHOCK_MIN_INTENSITY,
      PISHOCK_MAX_INTENSITY,
    );

    if (cmd.mode !== 'sound' && intensity === 0) {
      return { ok: true };
    }

    const op = PISHOCK_OP[cmd.mode];
    const payload: PiShockOperatePayload = {
      Username: this.#username,
      Apikey: this.#apiKey,
      Code: this.#shareCode,
      Name: this.#logName,
      Op: op,
      Duration: durationSec,
    };
    if (cmd.mode !== 'sound') {
      payload.Intensity = intensity;
    }

    return this.#postOperate(payload);
  }

  /**
   * PiShock's legacy HTTP API has no dedicated stop endpoint. Sending a
   * vibrate command with Intensity 0 and Duration 1 is the documented-safe
   * way to override an active pulse with zero output without triggering a
   * shock or beep. Always attempted regardless of previous send state.
   */
  async stop(): Promise<DriverResult> {
    const payload: PiShockOperatePayload = {
      Username: this.#username,
      Apikey: this.#apiKey,
      Code: this.#shareCode,
      Name: this.#logName,
      Op: PISHOCK_OP.vibrate,
      Duration: PISHOCK_MIN_DURATION_SEC,
      Intensity: 0,
    };
    return this.#postOperate(payload);
  }

  async status(): Promise<DriverStatus> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/api/GetShockerInfo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          Username: this.#username,
          Apikey: this.#apiKey,
          Code: this.#shareCode,
        }),
      });
    } catch {
      return { online: false };
    }

    if (!response.ok) {
      return { online: false };
    }

    try {
      const json: unknown = await response.json();
      const parsed = piShockInfoSchema.safeParse(json);
      if (!parsed.success) {
        return { online: false };
      }
      // PiShock HTTP GetShockerInfo does not expose a battery percentage.
      return { online: parsed.data.online === true };
    } catch {
      return { online: false };
    }
  }

  async #postOperate(payload: PiShockOperatePayload): Promise<DriverResult> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/api/apioperate/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      return mapNetworkError(err, 'PiShock', this.#secrets());
    }

    if (!response.ok) {
      return mapHttpError(response.status, 'PiShock');
    }

    try {
      const body = await response.text();
      return mapPiShockBody(body);
    } catch (err) {
      return mapNetworkError(err, 'PiShock', this.#secrets());
    }
  }
}
