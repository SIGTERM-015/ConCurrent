import type { PushSubscriptionInput } from '@concurrent/core';
import type { Env } from './access';
import { seal, unseal } from './credentials';

// Web Push. Without a message it only wakes a phone, which then reads the device with its own key. A message is
// encrypted for one browser, so the service that carries it cannot read it.
const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const DH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const CONTEXT = 'push_key';
/** The browser waits for a phone that is off this long. After that it would be old news. */
const TTL_SECONDS = 3600;
const RECORD_BYTES = 4096;

const encoder = new TextEncoder();
const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json64 = (value: object) => base64url(encoder.encode(JSON.stringify(value)));
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));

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

/** What the notification says. `sw.js` shows it. */
export type Message = { title: string; body: string; tag: string };
type Push = { endpoint: string; sealed?: { keys: PushSubscriptionInput['keys']; message: Message } };

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}
/** RFC 8291: one record of `aes128gcm`, for the browser that made these keys. */
async function encrypt({ p256dh, auth }: PushSubscriptionInput['keys'], message: Message) {
  const theirs = fromBase64url(p256dh);
  const mine = (await crypto.subtle.generateKey(DH, true, ['deriveBits'])) as CryptoKeyPair;
  const sender = new Uint8Array((await crypto.subtle.exportKey('raw', mine.publicKey)) as ArrayBuffer);
  const browser = await crypto.subtle.importKey('raw', theirs, DH, false, []);
  // The types of Workers call it `$public`, which is not what the runtime reads.
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: browser } as unknown as SubtleCryptoDeriveKeyAlgorithm, mine.privateKey, 256));
  const secret = await hkdf(fromBase64url(auth), shared, join(encoder.encode('WebPush: info\0'), theirs, sender), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, encoder.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, encoder.encode('Content-Encoding: nonce\0'), 12);
  // The 2 marks the last record.
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(encoder.encode(JSON.stringify(message)), Uint8Array.of(2)));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_BYTES);
  return join(salt, size, Uint8Array.of(sender.length), sender, new Uint8Array(data));
}

/** A push that is lost must never break what caused it. */
async function send(env: Env, pushes: Push[]) {
  if (!pushes.length) return;
  try {
    const { publicKey, privateKey } = await pair(env);
    const key = await crypto.subtle.importKey('jwk', JSON.parse(await unseal(env.CREDENTIALS_KEY, CONTEXT, privateKey)) as JsonWebKey, EC, false, ['sign']);
    const results = await Promise.allSettled(
      pushes.map(async ({ endpoint, sealed }) => {
        const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS, sub: 'https://github.com/SIGTERM-015/ConCurrent' };
        const unsigned = json64({ typ: 'JWT', alg: 'ES256' }) + '.' + json64(claims);
        const signature = base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned)));
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            TTL: String(TTL_SECONDS),
            Urgency: 'high',
            Authorization: `vapid t=${unsigned}.${signature}, k=${publicKey}`,
            ...(sealed && { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }),
          },
          body: sealed && (await encrypt(sealed.keys, sealed.message)),
          signal: AbortSignal.timeout(10_000),
        });
        await response.body?.cancel();
        // The browser gave the address up. A key goes on working for the notification's buttons.
        if (response.status === 404 || response.status === 410)
          await env.DB.batch([
            env.DB.prepare('UPDATE device_keys SET push=NULL WHERE push=?').bind(endpoint),
            env.DB.prepare('DELETE FROM pushes WHERE endpoint=?').bind(endpoint),
          ]);
        else if (!response.ok) console.error('push', response.status);
      }),
    );
    for (const result of results) if (result.status === 'rejected') console.error('push', result.reason);
  } catch (error) {
    console.error('push', error);
  }
}

/** Tells the phones that show a notification for a device that it changed. */
export const wake = (env: Env, endpoints: string[]) => send(env, endpoints.map((endpoint) => ({ endpoint })));

/** The phones that show a notification for a device, but for the one that made the change. */
export async function phonesOf(env: Env, device: string, except = '') {
  const rows = await env.DB.prepare('SELECT push FROM device_keys WHERE deviceId=? AND id<>? AND push IS NOT NULL').bind(device, except).all<{ push: string }>();
  return rows.results.map((row) => row.push);
}

/** Tells the people the owner chose, and who said yes, that they have put the device on. Not whoever could not use it now anyway. */
export async function tell(env: Env, device: { id: string; name: string }, ownerName: string | null) {
  const rows = await env.DB.prepare(
    `SELECT p.* FROM grants g JOIN pushes p ON p.userId=g.userId WHERE g.deviceId=? AND g.told=1 AND g.takes=1
    AND json_extract(g.policy,'$.paused') IS NOT 1
    AND (json_extract(g.policy,'$.expiresAt') IS NULL OR julianday(json_extract(g.policy,'$.expiresAt')) > julianday('now'))`,
  )
    .bind(device.id)
    .all<{ endpoint: string; p256dh: string; auth: string; language: 'es' | 'en' }>();
  await send(
    env,
    rows.results.map(({ endpoint, p256dh, auth, language }) => {
      const title = language === 'es' ? (ownerName ? `${ownerName} se lo ha puesto` : 'Se lo ha puesto') : ownerName ? `${ownerName} put it on` : 'They put it on';
      return { endpoint, sealed: { keys: { p256dh, auth }, message: { title, body: device.name, tag: 'on-' + device.id } } };
    }),
  );
}
