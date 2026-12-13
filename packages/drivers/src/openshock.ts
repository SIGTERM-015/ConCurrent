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

export const DEFAULT_OPENSHOCK_BASE_URL = 'https://api.openshock.app';
export const DEFAULT_OPENSHOCK_USER_AGENT = 'ConCurrent/0.1 (+https://github.com/SIGTERM-015/ConCurrent)';

/**
 * OpenShock API hard limits verified against OpenShock/Internal.Net
 * Internal.Common/Constants/HardLimits.cs and https://api.openshock.app/openapi.json:
 * - ControlType: "Stop" | "Shock" | "Vibrate" | "Sound"
 * - intensity: integer 0..100
 * - duration: integer milliseconds 300..65535
 */
export const OPENSHOCK_MIN_INTENSITY = 0;
export const OPENSHOCK_MAX_INTENSITY = 100;
export const OPENSHOCK_MIN_DURATION_MS = 300;
export const OPENSHOCK_MAX_DURATION_MS = 65_535;

export const openShockConfigSchema = z.object({
  kind: z.literal('openshock'),
  apiToken: z.string().min(1),
  shockerId: z.string().uuid(),
  customName: z.string().min(1).max(64).optional(),
  exclusive: z.boolean().default(false),
  userAgent: z.string().min(1).max(1024).default(DEFAULT_OPENSHOCK_USER_AGENT),
  baseUrl: z.string().url().default(DEFAULT_OPENSHOCK_BASE_URL),
});

export type OpenShockConfigInput = z.input<typeof openShockConfigSchema>;
export type OpenShockConfig = z.output<typeof openShockConfigSchema>;

type OpenShockControlType = 'Stop' | 'Shock' | 'Vibrate' | 'Sound';

const OPENSHOCK_CONTROL_TYPE: Record<DriverMode, Exclude<OpenShockControlType, 'Stop'>> = {
  shock: 'Shock',
  vibrate: 'Vibrate',
  sound: 'Sound',
};

interface OpenShockControlItem {
  id: string;
  type: OpenShockControlType;
  intensity: number;
  duration: number;
  exclusive: boolean;
}

interface OpenShockControlRequest {
  shocks: OpenShockControlItem[];
  customName?: string;
}

const openShockShockerResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    device: z.string().uuid(),
    isPaused: z.boolean().optional(),
  }),
});

/**
 * Clamps duration in milliseconds to OpenShock's [300, 65535] ms range without
 * exceeding the requested duration. Returns null if the requested duration is
 * below 300 ms so we never silently extend a pulse longer than requested.
 */
export function toOpenShockDurationMs(durationMs: number): number | null {
  if (!Number.isFinite(durationMs) || durationMs < OPENSHOCK_MIN_DURATION_MS) {
    return null;
  }
  return clampFloor(durationMs, OPENSHOCK_MIN_DURATION_MS, OPENSHOCK_MAX_DURATION_MS);
}

export class OpenShockDriver implements DeviceDriver {
  readonly kind = 'openshock' as const;

  readonly #apiToken: string;
  readonly #shockerId: string;
  readonly #customName: string | undefined;
  readonly #exclusive: boolean;
  readonly #userAgent: string;
  readonly #baseUrl: string;
  readonly #fetch: FetchLike;

  constructor(config: OpenShockConfigInput, deps: DriverDependencies = {}) {
    const parsed = openShockConfigSchema.parse(config);
    this.#apiToken = parsed.apiToken;
    this.#shockerId = parsed.shockerId;
    this.#customName = parsed.customName;
    this.#exclusive = parsed.exclusive;
    this.#userAgent = parsed.userAgent;
    this.#baseUrl = normalizeBaseUrl(parsed.baseUrl);
    this.#fetch = deps.fetch ?? ((input, init) => fetch(input, init));
  }

  #secrets(): readonly string[] {
    return [this.#apiToken];
  }

  #headers(includeJsonContentType: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      'Open-Shock-Token': this.#apiToken,
      'User-Agent': this.#userAgent,
      Accept: 'application/json',
    };
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  async send(cmd: DriverCommand): Promise<DriverResult> {
    const duration = toOpenShockDurationMs(cmd.durationMs);
    if (duration === null) {
      return {
        ok: false,
        error: 'OpenShock API requires a duration of at least 300 ms',
      };
    }

    const intensity = clampFloor(
      cmd.intensity,
      OPENSHOCK_MIN_INTENSITY,
      OPENSHOCK_MAX_INTENSITY,
    );

    if (cmd.mode !== 'sound' && intensity === 0) {
      return { ok: true };
    }

    const body: OpenShockControlRequest = {
      shocks: [
        {
          id: this.#shockerId,
          type: OPENSHOCK_CONTROL_TYPE[cmd.mode],
          intensity,
          duration,
          exclusive: this.#exclusive,
        },
      ],
    };
    if (this.#customName !== undefined) {
      body.customName = this.#customName;
    }

    return this.#postControl(body);
  }

  /**
   * Sends an explicit Stop control frame with intensity 0 and the minimum valid
   * duration (300 ms, required by OpenShock's Range(300, 65535) validation).
   * Sets exclusive=true so stop overrides active live control sessions.
   * Always attempted regardless of previous send state.
   */
  async stop(): Promise<DriverResult> {
    const body: OpenShockControlRequest = {
      shocks: [
        {
          id: this.#shockerId,
          type: 'Stop',
          intensity: 0,
          duration: OPENSHOCK_MIN_DURATION_MS,
          exclusive: true,
        },
      ],
    };
    if (this.#customName !== undefined) {
      body.customName = this.#customName;
    }

    return this.#postControl(body);
  }

  /**
   * Resolves the hub device ID via GET /1/shockers/{shockerId}, then checks
   * GET /2/devices/{deviceId}/lcg which returns 200 when the hub is connected
   * to a live control gateway and 404 (Device.NotOnline) when offline.
   * OpenShock's HTTP API does not expose battery percentage.
   */
  async status(): Promise<DriverStatus> {
    let shockerRes: Response;
    try {
      shockerRes = await this.#fetch(
        `${this.#baseUrl}/1/shockers/${encodeURIComponent(this.#shockerId)}`,
        {
          method: 'GET',
          headers: this.#headers(false),
        },
      );
    } catch {
      return { online: false };
    }

    if (!shockerRes.ok) {
      return { online: false };
    }

    let deviceId: string;
    try {
      const json: unknown = await shockerRes.json();
      const parsed = openShockShockerResponseSchema.safeParse(json);
      if (!parsed.success) {
        return { online: false };
      }
      deviceId = parsed.data.data.device;
    } catch {
      return { online: false };
    }

    try {
      const lcgRes = await this.#fetch(
        `${this.#baseUrl}/2/devices/${encodeURIComponent(deviceId)}/lcg`,
        {
          method: 'GET',
          headers: this.#headers(false),
        },
      );
      return { online: lcgRes.ok };
    } catch {
      return { online: false };
    }
  }

  async #postControl(body: OpenShockControlRequest): Promise<DriverResult> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/2/shockers/control`, {
        method: 'POST',
        headers: this.#headers(true),
        body: JSON.stringify(body),
      });
    } catch (err) {
      return mapNetworkError(err, 'OpenShock', this.#secrets());
    }

    if (!response.ok) {
      return mapHttpError(response.status, 'OpenShock');
    }

    return { ok: true };
  }
}
