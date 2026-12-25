import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createClerkStandIn, encodePublishableKey } from '../clerk.mjs';

function decodeJwtPart(segment) {
	return JSON.parse(Buffer.from(segment.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

describe('e2e Clerk stand-in', () => {
	let clockMs = 1_700_000_000_000;
	const clerk = createClerkStandIn({ now: () => clockMs });
	let info;

	before(async () => {
		info = await clerk.listen(0);
	});

	after(() => clerk.close());

	test('serves JWKS at /.well-known/jwks.json and encodes a valid pk_test_ publishable key', async () => {
		const res = await fetch(info.jwksUrl);
		assert.equal(res.status, 200);
		const body = await res.json();
		assert.equal(body.keys.length, 1);
		assert.equal(body.keys[0].kty, 'RSA');
		assert.equal(body.keys[0].alg, 'RS256');
		assert.equal(body.keys[0].use, 'sig');
		assert.equal(body.keys[0].kid, clerk.kid);

		const pk = encodePublishableKey('clerk.example.test');
		assert.ok(pk.startsWith('pk_test_'));
		assert.equal(Buffer.from(pk.slice('pk_test_'.length), 'base64').toString('utf8'), 'clerk.example.test$');
	});

	test('mints RS256 tokens with a chosen lifetime that verify against the served JWKS', async () => {
		const { token, claims } = clerk.mintToken({ sub: 'user_alice', ttlSeconds: 45 });
		assert.equal(claims.sub, 'user_alice');
		assert.equal(claims.iss, info.issuer);
		assert.equal(claims.exp - claims.iat, 45);

		const [h, p, s] = token.split('.');
		const header = decodeJwtPart(h);
		const payload = decodeJwtPart(p);
		assert.equal(header.alg, 'RS256');
		assert.equal(header.kid, clerk.kid);
		assert.equal(payload.sub, 'user_alice');
		assert.equal(payload.exp, Math.floor(clockMs / 1000) + 45);

		const { keys } = await (await fetch(info.jwksUrl)).json();
		const cryptoKey = await crypto.subtle.importKey(
			'jwk',
			keys[0],
			{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
			false,
			['verify'],
		);
		const sigBytes = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
		const valid = await crypto.subtle.verify(
			{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
			cryptoKey,
			sigBytes,
			new TextEncoder().encode(`${h}.${p}`),
		);
		assert.equal(valid, true);
	});

	test('HTTP /token endpoint mints tokens with requested subject and TTL', async () => {
		const res = await fetch(`${info.url}/token`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ sub: 'user_bob', ttlSeconds: 10 }),
		});
		assert.equal(res.status, 200);
		const body = await res.json();
		assert.equal(body.claims.sub, 'user_bob');
		assert.equal(body.claims.exp - body.claims.iat, 10);

		const viaGet = await fetch(`${info.url}/token?sub=user_carol&ttl=120`);
		assert.equal(viaGet.status, 200);
		const getBody = await viaGet.json();
		assert.equal(getBody.claims.sub, 'user_carol');
		assert.equal(getBody.claims.exp - getBody.claims.iat, 120);
	});
});
