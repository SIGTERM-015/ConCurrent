// Inbound webhook signatures. The sender signs `${t}.${n}.${body}` with HMAC-SHA256 and the webhook secret and
// sends `X-Concurrent-Signature: t=<unix seconds>,n=<nonce>,v1=<hex digest>`. The receiver accepts a timestamp
// within TOLERANCE_SECONDS of its clock and each nonce once inside that window.
export const SIGNATURE_HEADER = 'X-Concurrent-Signature';
export const TOLERANCE_SECONDS = 300;

const encoder = new TextEncoder();
export const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** HMAC-SHA256 as hexadecimal digits. */
export async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
}
export const sign = (secret: string, timestamp: number, nonce: string, body: string) => hmac(secret, `${timestamp}.${nonce}.${body}`);

export function signatureHeader(timestamp: number, nonce: string, digest: string) {
  return `t=${timestamp},n=${nonce},v1=${digest}`;
}

/** Compares two strings in time that depends only on their lengths. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export type Signature = { timestamp: number; nonce: string; digest: string };

/** Checks the format and the clock window, which needs no secret. Whether it is good, `isSignedWith` says. */
export function readSignature(header: string | undefined, nowSeconds: number): ({ ok: true } & Signature) | { ok: false; reason: 'malformed' | 'stale' } {
  const match = header?.match(/^t=(\d{1,12}),n=([A-Za-z0-9_-]{16,128}),v1=([0-9a-f]{64})$/);
  if (!match) return { ok: false, reason: 'malformed' };
  const timestamp = Number(match[1]);
  if (Math.abs(nowSeconds - timestamp) > TOLERANCE_SECONDS) return { ok: false, reason: 'stale' };
  return { ok: true, timestamp, nonce: match[2]!, digest: match[3]! };
}
/** Nonce reuse is the caller's job, since it needs storage. */
export const isSignedWith = async (secret: string, { timestamp, nonce, digest }: Signature, body: string) =>
  constantTimeEqual(await sign(secret, timestamp, nonce, body), digest);
