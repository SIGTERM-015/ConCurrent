import type { Env } from './access';
import { seal, unseal } from './credentials';

// Web Push without content. It only wakes a phone, which then reads the device with its own key.
const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const CONTEXT = 'push_key';
/** The browser waits for a phone that is off this long. After that it would be old news. */
const TTL_SECONDS = 3600;

const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const text = (value: object) => base64url(new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer);

type Pair = { publicKey: string; privateKey: string };
const stored = (env: Env) => env.DB.prepare('SELECT publicKey, privateKey FROM push_key WHERE id=1').first<Pair>();

async function pair(env: Env): Promise<Pair> {
  const found = await stored(env);
  if (found) return found;
  const made = (await crypto.subtle.generateKey(EC, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', made.privateKey));
  // Of two made at once, the first to arrive stays.
  await env.DB.prepare('INSERT OR IGNORE INTO push_key(id, publicKey, privateKey) VALUES (1,?,?)')
    .bind(base64url((await crypto.subtle.exportKey('raw', made.publicKey)) as ArrayBuffer), await seal(env.CREDENTIALS_KEY, CONTEXT, jwk))
    .run();
  return (await stored(env))!;
}
/** What a browser needs to accept pushes from this server only. */
export const pushKey = async (env: Env) => (await pair(env)).publicKey;

/** Tells these addresses that something changed. A push that is lost must never break what caused it. */
export async function wake(env: Env, endpoints: string[]) {
  if (!endpoints.length) return;
  try {
    const { publicKey, privateKey } = await pair(env);
    const key = await crypto.subtle.importKey('jwk', JSON.parse(await unseal(env.CREDENTIALS_KEY, CONTEXT, privateKey)) as JsonWebKey, EC, false, ['sign']);
    await Promise.all(
      endpoints.map(async (endpoint) => {
        const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS, sub: 'https://github.com/SIGTERM-015/ConCurrent' };
        const unsigned = text({ typ: 'JWT', alg: 'ES256' }) + '.' + text(claims);
        const signature = base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)));
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { TTL: String(TTL_SECONDS), Urgency: 'high', Authorization: `vapid t=${unsigned}.${signature}, k=${publicKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        await response.body?.cancel();
        // The browser gave the address up. The key goes on working for the notification's buttons.
        if (response.status === 404 || response.status === 410) await env.DB.prepare('UPDATE device_keys SET push=NULL WHERE push=?').bind(endpoint).run();
        else if (!response.ok) console.error('push', response.status);
      }),
    );
  } catch (error) {
    console.error('push', error);
  }
}

/** The phones that show a notification for a device, but for the one that made the change. */
export async function phonesOf(env: Env, device: string, except = '') {
  const rows = await env.DB.prepare('SELECT push FROM device_keys WHERE deviceId=? AND id<>? AND push IS NOT NULL').bind(device, except).all<{ push: string }>();
  return rows.results.map((row) => row.push);
}
