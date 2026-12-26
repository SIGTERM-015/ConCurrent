// Throwaway Clerk stand-in for local and end-to-end tests:
// - Generates an ephemeral 2048-bit RSA keypair on startup
// - Serves /.well-known/jwks.json (and /jwks)
// - Mints RS256 JWTs with a chosen lifetime (ttlSeconds) and subject
// - Encodes a matching CLERK_PUBLISHABLE_KEY (`pk_test_<base64(host + '$')>`)
//
// Usable programmatically via `createClerkStandIn(...)`, or from the command line:
//   node e2e/clerk.mjs --port 4222
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

function base64Url(input) {
	const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
	return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Encodes a host (without scheme, e.g. `127.0.0.1:4222` or `clerk.example.test`) as a Clerk test publishable key. */
export function encodePublishableKey(host, env = 'test') {
	return `pk_${env}_${Buffer.from(`${host}$`, 'utf8').toString('base64')}`;
}

export function createClerkStandIn(options = {}) {
	const kid = options.kid ?? `e2e-key-${randomUUID().slice(0, 8)}`;
	const now = options.now ?? (() => Date.now());
	const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	const rawJwk = publicKey.export({ format: 'jwk' });
	const jwk = {
		kty: rawJwk.kty,
		n: rawJwk.n,
		e: rawJwk.e,
		kid,
		use: 'sig',
		alg: 'RS256',
	};

	let defaultIssuer = options.issuer ?? null;

	function mintToken({ sub = 'user_e2e_owner', ttlSeconds = 300, issuer, nbfOffsetSeconds = 0, extraClaims = {} } = {}) {
		if (!Number.isFinite(ttlSeconds)) {
			throw new Error(`ttlSeconds must be a finite number, got ${ttlSeconds}`);
		}
		const iss = issuer ?? defaultIssuer;
		if (!iss) {
			throw new Error('Issuer is not set yet; call listen() first or pass `issuer` explicitly.');
		}
		const iat = Math.floor(now() / 1000);
		const exp = iat + Math.floor(ttlSeconds);
		const nbf = iat + Math.floor(nbfOffsetSeconds);
		const header = { typ: 'JWT', alg: 'RS256', kid };
		const payload = { iss, sub, iat, nbf, exp, ...extraClaims };
		const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
		const signer = createSign('RSA-SHA256');
		signer.update(signingInput);
		signer.end();
		const signature = base64Url(signer.sign(privateKey));
		return { token: `${signingInput}.${signature}`, claims: payload };
	}

	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		const method = req.method ?? 'GET';
		if (method === 'GET' && (url.pathname === '/.well-known/jwks.json' || url.pathname === '/jwks')) {
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify({ keys: [jwk] }));
			return;
		}
		if (method === 'POST' && url.pathname === '/token') {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			let body = {};
			const raw = Buffer.concat(chunks).toString('utf8').trim();
			if (raw) {
				try {
					body = JSON.parse(raw);
				} catch {
					res.writeHead(400, { 'content-type': 'application/json' });
					res.end(JSON.stringify({ error: 'Malformed JSON body' }));
					return;
				}
			}
			const minted = mintToken({
				sub: typeof body.sub === 'string' && body.sub ? body.sub : 'user_e2e_owner',
				ttlSeconds: body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 300,
				issuer: typeof body.issuer === 'string' && body.issuer ? body.issuer : undefined,
				nbfOffsetSeconds: body.nbfOffsetSeconds !== undefined ? Number(body.nbfOffsetSeconds) : 0,
			});
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify(minted));
			return;
		}
		if (method === 'GET' && url.pathname === '/token') {
			const sub = url.searchParams.get('sub') || 'user_e2e_owner';
			const ttlParam = url.searchParams.get('ttl');
			const ttlSeconds = ttlParam !== null ? Number(ttlParam) : 300;
			const minted = mintToken({ sub, ttlSeconds });
			res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
			res.end(JSON.stringify(minted));
			return;
		}
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: 'not_found' }));
	});

	return {
		server,
		kid,
		jwk,
		mintToken,
		async listen(port = 0, host = '127.0.0.1') {
			await new Promise((resolve, reject) => {
				server.once('error', reject);
				server.listen(port, host, () => {
					server.off('error', reject);
					resolve();
				});
			});
			const address = server.address();
			const actualPort = typeof address === 'object' && address ? address.port : port;
			const url = `http://${host}:${actualPort}`;
			if (!defaultIssuer) defaultIssuer = url;
			const issuerHost = defaultIssuer.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
			return {
				host,
				port: actualPort,
				url,
				issuer: defaultIssuer,
				jwksUrl: `${url}/.well-known/jwks.json`,
				publishableKey: encodePublishableKey(issuerHost),
			};
		},
		close() {
			return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
		},
	};
}

function parseCliArgs(argv) {
	let port = 4222;
	let host = '127.0.0.1';
	let issuer;
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[++i]);
		else if (argv[i].startsWith('--port=')) port = Number(argv[i].slice('--port='.length));
		else if (argv[i] === '--host' && argv[i + 1]) host = argv[++i];
		else if (argv[i].startsWith('--host=')) host = argv[i].slice('--host='.length);
		else if (argv[i] === '--issuer' && argv[i + 1]) issuer = argv[++i];
		else if (argv[i].startsWith('--issuer=')) issuer = argv[i].slice('--issuer='.length);
	}
	if (!Number.isInteger(port) || port < 0 || port > 65535) {
		throw new Error(`Invalid --port value: ${port}`);
	}
	return { host, port, issuer };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { host, port, issuer } = parseCliArgs(process.argv.slice(2));
	const clerk = createClerkStandIn({ issuer });
	const info = await clerk.listen(port, host);
	console.log(`Fake Clerk stand-in listening on ${info.url}`);
	console.log(`  JWKS: ${info.jwksUrl}`);
	console.log(`  Issuer: ${info.issuer}`);
	console.log(`  Publishable key: ${info.publishableKey}`);
	console.log(`  Mint token: GET ${info.url}/token?sub=user_1&ttl=60`);
	const shutdown = () => clerk.close().then(() => process.exit(0));
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);
}
