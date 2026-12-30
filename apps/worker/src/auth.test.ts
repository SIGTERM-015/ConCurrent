import { expect, it } from 'vitest';
import { createVerifier } from './auth';

const issuer = 'https://identity.test';
const page = 'https://concurrent.example';
const env = { CLERK_PUBLISHABLE_KEY: 'pk_test_' + btoa('identity.test$') };
const encode = (value: string | ArrayBuffer) =>
  Buffer.from(typeof value === 'string' ? value : new Uint8Array(value)).toString('base64url');

it('keeps accepting sign-ins with the last good keys while new ones cannot be read', async () => {
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
  const pair = (await crypto.subtle.generateKey(rsa, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k', use: 'sig' };
  const now = Date.now();
  const input =
    encode(JSON.stringify({ alg: 'RS256', kid: 'k' })) + '.' + encode(JSON.stringify({ iss: issuer, sub: 'ana', azp: page, exp: Math.floor(now / 1000) + 600 }));
  const token = input + '.' + encode(await crypto.subtle.sign(rsa.name, pair.privateKey, new TextEncoder().encode(input)));

  let answer: () => Response = () => Response.json({ keys: [jwk] });
  let reads = 0;
  const verify = createVerifier(async () => (reads++, answer()));
  expect(await verify(token, env, page, now)).toMatchObject({ kind: 'member', id: 'ana' });
  let at = now + 61_000;
  for (const broken of [() => new Response(null, { status: 503 }), () => new Response('oops'), () => { throw new Error('offline'); }]) {
    answer = broken;
    reads = 0;
    // A key server that does not answer may delay one request, not every one.
    for (const later of [0, 1000, 9000]) expect(await verify(token, env, page, at + later)).toMatchObject({ kind: 'member', id: 'ana' });
    expect(reads).toBe(1);
    at += 11_000;
  }
  answer = () => Response.json({ keys: [] });
  expect(await verify(token, env, page, at)).toBeNull();
});
