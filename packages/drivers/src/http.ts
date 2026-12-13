import type { DriverResult } from './types.ts';

/**
 * Maps an HTTP status code to a safe, credential-free error result.
 * Never includes request headers, tokens, API keys, share codes, or raw error
 * bodies that might echo credentials back.
 */
export function mapHttpError(status: number, provider: string): DriverResult {
  if (status === 401) {
    return { ok: false, error: `${provider} authentication failed (HTTP 401)` };
  }
  if (status === 403) {
    return { ok: false, error: `${provider} permission denied (HTTP 403)` };
  }
  if (status === 404) {
    return { ok: false, error: `${provider} device or share not found (HTTP 404)` };
  }
  if (status === 412) {
    return { ok: false, error: `${provider} shocker is paused (HTTP 412)` };
  }
  if (status === 429) {
    return { ok: false, error: `${provider} rate limited (HTTP 429)` };
  }
  if (status >= 500 && status <= 599) {
    return { ok: false, error: `${provider} server error (HTTP ${status})` };
  }
  return { ok: false, error: `${provider} request failed (HTTP ${status})` };
}

/**
 * Maps a thrown network or fetch error to a safe DriverResult.
 * Strips any secret values that might appear in an exception message.
 */
export function mapNetworkError(
  err: unknown,
  provider: string,
  secrets: readonly string[],
): DriverResult {
  const raw = err instanceof Error ? err.message : 'network request failed';
  let sanitized = raw || 'network request failed';
  for (const secret of secrets) {
    if (secret.length > 0 && sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }
  return { ok: false, error: `${provider} network error: ${sanitized}` };
}

/**
 * Removes trailing slashes from a base URL without mutating valid origins.
 */
export function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Clamps a numeric value to [min, max], rounding down so the result never
 * exceeds the requested value. Non-finite inputs return min.
 */
export function clampFloor(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  const floored = Math.floor(value);
  if (floored < min) {
    return min;
  }
  if (floored > max) {
    return max;
  }
  return floored;
}
