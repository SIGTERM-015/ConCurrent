import { HTTPException } from 'hono/http-exception';

const encoder = new TextEncoder();
const decode = (input: string) => Uint8Array.from(atob(input), (c) => c.charCodeAt(0));
const encode = (input: Uint8Array) => btoa(Array.from(input, (c) => String.fromCharCode(c)).join(''));
function unavailable() {
  return new HTTPException(503, { message: 'credentials_unavailable' });
}
async function key(value: string) {
  const bytes = decode(value);
  if (bytes.length !== 32) throw unavailable();
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const SECRET_LENGTH = 32;
/** GUEST_TOKEN_SECRET, for whatever signs with it. With a short one, whoever reads the database could find it out from one signature. */
export function signingSecret({ GUEST_TOKEN_SECRET: secret }: { GUEST_TOKEN_SECRET?: string }): string {
  if (secret && secret.length >= SECRET_LENGTH) return secret;
  console.error(`GUEST_TOKEN_SECRET has fewer than ${SECRET_LENGTH} characters`);
  throw new HTTPException(503, { message: 'signing_unavailable' });
}

export async function seal(secret: string, context: string, value: string) {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
      await key(secret),
      encoder.encode(value),
    );
    return encode(iv) + '.' + encode(new Uint8Array(data));
  } catch {
    throw unavailable();
  }
}

export async function unseal(secret: string, context: string, ciphertext: string) {
  try {
    const [iv, data] = ciphertext.split('.');
    const bytes = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: decode(iv!),
        additionalData: encoder.encode(context),
      },
      await key(secret),
      decode(data!),
    );
    return new TextDecoder().decode(bytes);
  } catch {
    throw unavailable();
  }
}
