// Throwaway Clerk stand-in: a key of its own, tokens signed with it for as long as asked, and the publishable key that
// leads to it.
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

const base64Url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Encodes a host without scheme, such as `clerk.example.test`, as a Clerk test publishable key. */
export const encodePublishableKey = (host) => `pk_test_${Buffer.from(`${host}$`).toString('base64')}`;

export function createClerkStandIn({ issuer, now = () => Date.now() }) {
	const kid = `e2e-key-${randomUUID().slice(0, 8)}`;
	const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	return {
		jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' },
		/** `azp` is the origin of the page that asks. */
		mintToken({ sub, azp, ttlSeconds }) {
			const iat = Math.floor(now() / 1000);
			const input = `${base64Url({ typ: 'JWT', alg: 'RS256', kid })}.${base64Url({ iss: issuer, sub, azp, iat, nbf: iat, exp: iat + ttlSeconds })}`;
			return `${input}.${sign('sha256', Buffer.from(input), privateKey).toString('base64url')}`;
		},
	};
}
