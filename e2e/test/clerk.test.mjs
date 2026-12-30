import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { test } from 'node:test';
import { createClerkStandIn, encodePublishableKey } from '../clerk.mjs';

test('encodes the host in a publishable key', () => {
	assert.equal(encodePublishableKey('clerk.example.test'), 'pk_test_Y2xlcmsuZXhhbXBsZS50ZXN0JA==');
});

test('mints tokens with a chosen lifetime that verify against its public key', () => {
	const clerk = createClerkStandIn({ issuer: 'https://clerk.example.test', now: () => 1_700_000_000_000 });
	assert.equal(clerk.jwk.d, undefined);
	const [header, payload, signature] = clerk.mintToken({ sub: 'user_alice', azp: 'https://app.example.test', ttlSeconds: 45 }).split('.');
	const read = (part) => JSON.parse(Buffer.from(part, 'base64url'));
	assert.deepEqual(read(header), { typ: 'JWT', alg: 'RS256', kid: clerk.jwk.kid });
	assert.deepEqual(read(payload), { iss: 'https://clerk.example.test', sub: 'user_alice', azp: 'https://app.example.test', iat: 1_700_000_000, nbf: 1_700_000_000, exp: 1_700_000_045 });
	const key = createPublicKey({ key: clerk.jwk, format: 'jwk' });
	assert.equal(verify('sha256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url')), true);
});
