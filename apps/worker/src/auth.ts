import { GuestGrantSchema, type DeviceKeyShot } from '@concurrent/core';
import { z } from 'zod';

export type AuthEnv = { CLERK_PUBLISHABLE_KEY: string; GUEST_TOKEN_SECRET: string };

/** A publishable key is `pk_<env>_` plus the base64 of the instance's host and a `$`. The host is also the issuer. */
export function clerkIssuer(publishableKey: string): string | null {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/=]+)$/.exec(publishableKey)?.[1];
  if (!encoded) return null;
  try {
    const host = /^([a-z0-9.-]+)\$$/i.exec(atob(encoded))?.[1];
    return host ? 'https://' + host : null;
  } catch {
    return null;
  }
}
const GuestClaims = z.object({
  iss: z.literal('concurrent:guest'),
  sub: z.string().min(1).max(256),
  space: z.string().min(1),
  devices: z.array(z.string().min(1)).min(1),
  grant: GuestGrantSchema,
  exp: z.int().positive(),
});
export type Guest = z.infer<typeof GuestClaims>;
export type Actor =
  | { kind: 'member'; id: string; expires: number }
  | { kind: 'guest'; id: string; expires: number; space: string }
  | {
      kind: 'device_key';
      id: string;
      userId: string;
      deviceId: string;
      shot: DeviceKeyShot | null;
      expires: number;
    };

const encoder = new TextEncoder();
const encode = (input: Uint8Array) =>
  btoa(String.fromCharCode(...input))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
function decode(input: string) {
  if (!/^[\w-]+$/.test(input)) throw new Error('Malformed token');
  return Uint8Array.from(atob(input.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
const segment = (obj: unknown) => encode(encoder.encode(JSON.stringify(obj)));
const json = (input: string) => JSON.parse(new TextDecoder().decode(decode(input))) as unknown;
function guestKey(secret: string) {
  if (!secret || encoder.encode(secret).length < 32) throw new Error('Guest signing key unavailable');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}
export async function signGuest(claims: Guest, secret: string): Promise<string> {
  const validated = GuestClaims.parse(claims);
  const payload = segment({ typ: 'JWT', alg: 'HS256' }) + '.' + segment(validated);
  return (
    payload +
    '.' +
    encode(new Uint8Array(await crypto.subtle.sign('HMAC', await guestKey(secret), encoder.encode(payload))))
  );
}

const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const Keys = z.object({
  keys: z.array(
    z.object({
      kty: z.string(),
      kid: z.string(),
      alg: z.string().optional(),
      use: z.string().optional(),
      n: z.string().optional(),
      e: z.string().optional(),
    }),
  ),
});
const ClerkClaims = z.object({
  iss: z.string(),
  sub: z.string().min(1).max(256),
  exp: z.int(),
  nbf: z.int().optional(),
});

export function createVerifier(fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { until: number; keys: ReturnType<typeof Keys.parse>['keys'] }>();
  return async (token: string, env: AuthEnv, now = Date.now()): Promise<Actor | null> => {
    try {
      if (token.length > 16384) return null;
      const parts = token.split('.');
      const [h, p, s] = parts;
      if (parts.length !== 3 || !h || !p || !s) return null;
      const header = z.object({ alg: z.string(), kid: z.string().optional() }).parse(json(h));
      const data = encoder.encode(h + '.' + p);
      if (header.alg === 'HS256') {
        if (!(await crypto.subtle.verify('HMAC', await guestKey(env.GUEST_TOKEN_SECRET), decode(s), data)))
          return null;
        const payload = GuestClaims.parse(json(p));
        const expires = Math.min(payload.exp * 1000, Date.parse(payload.grant.expiresAt));
        return now < expires ? { kind: 'guest', id: payload.sub, space: payload.space, expires } : null;
      }
      const issuer = clerkIssuer(env.CLERK_PUBLISHABLE_KEY);
      if (header.alg !== 'RS256' || !header.kid || !issuer) return null;
      const jwks = issuer + '/.well-known/jwks.json';
      const claims = ClerkClaims.parse(json(p));
      if (claims.iss !== issuer || claims.exp * 1000 <= now || (claims.nbf ?? 0) * 1000 > now)
        return null;
      let entry = cache.get(jwks);
      if (!entry || entry.until <= now) {
        try {
          const response = await fetcher(jwks, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
          if (!response.ok) throw new Error('HTTP ' + response.status);
          entry = { until: now + 60_000, keys: Keys.parse(await response.json()).keys };
          cache.set(jwks, entry);
        } catch (error) {
          // The last good keys keep a stop possible while new ones cannot be read.
          if (!entry) throw error;
          entry.until = now + 10_000;
        }
      }
      const jwk = entry.keys.find(
        (key) =>
          key.kid === header.kid &&
          key.kty === 'RSA' &&
          (!key.use || key.use === 'sig') &&
          (!key.alg || key.alg === 'RS256'),
      );
      if (!jwk || !jwk.n || !jwk.e) return null;
      const key = await crypto.subtle.importKey('jwk', jwk, rsa, false, ['verify']);
      return (await crypto.subtle.verify(rsa, key, decode(s), data))
        ? { kind: 'member', id: claims.sub, expires: claims.exp * 1000 }
        : null;
    } catch {
      return null;
    }
  };
}
