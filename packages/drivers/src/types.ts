/**
 * Shared driver types.
 *
 * Defined locally while @concurrent/core is being built in parallel.
 * Once @concurrent/core lands, these types must be re-exported from core
 * rather than duplicated here.
 */

export type DriverKind = 'pishock' | 'openshock';

export type DriverMode = 'vibrate' | 'sound' | 'shock';

export interface DriverCommand {
  mode: DriverMode;
  /** Requested intensity on a 0..100 scale. Drivers clamp defensively. */
  intensity: number;
  /** Requested duration in milliseconds. Drivers convert and clamp defensively. */
  durationMs: number;
}

export type DriverResult = { ok: true } | { ok: false; error: string };

export interface DriverStatus {
  online: boolean;
  battery?: number;
}

export interface DeviceDriver {
  readonly kind: DriverKind;
  send(cmd: DriverCommand): Promise<DriverResult>;
  stop(): Promise<DriverResult>;
  status(): Promise<DriverStatus>;
}

/**
 * Minimal fetch signature compatible with Cloudflare Workers and standard Fetch API.
 */
export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface DriverDependencies {
  fetch?: FetchLike;
}
