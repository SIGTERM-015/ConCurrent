// The built Worker and web app as they are deployed, in the local Workers runtime, with a browser in front and
// fake providers behind. Every outgoing request is answered here, so nothing can reach a real service.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, fetch as fetchSocket, Miniflare } from 'miniflare';
import { chromium } from 'playwright';
import { createClerkStandIn, encodePublishableKey } from '../clerk.mjs';
import { createProvidersServer } from '../providers.mjs';
import { migrate } from '../../apps/worker/test/migrate.mjs';

const CLERK_HOST = 'clerk.example.test';
const output = new URL('../../apps/worker/.cloudflare/output/v1/workers/default/', import.meta.url);

export async function startWorld({ version } = {}) {
	const clerk = createClerkStandIn({ issuer: `https://${CLERK_HOST}` });
	const providers = createProvidersServer();
	const provider = await providers.listen();
	const unexpected = [];

	async function outbound(request) {
		const url = new URL(request.url);
		if (url.href === `https://${CLERK_HOST}/.well-known/jwks.json`) return Response.json({ keys: [clerk.jwk] });
		if (url.host === 'broker.pishock.com') return fetchSocket(provider + url.pathname + url.search, { headers: { Upgrade: 'websocket' } });
		if (url.host !== 'api.pishock.com') {
			unexpected.push(request.url);
			return new Response(null, { status: 502 });
		}
		const body = request.method === 'GET' ? undefined : await request.text();
		// Fetch sets these two itself, and in Node 22 it refuses a request that brings its own length.
		const { host: _host, 'content-length': _length, ...headers } = Object.fromEntries(request.headers);
		return fetch(provider + url.pathname + url.search, { method: request.method, headers, body });
	}

	const config = JSON.parse(await readFile(new URL('worker.config.json', output), 'utf8'));
	const text = Object.entries(config.env).filter(([, b]) => b.type === 'text').map(([name, b]) => [name, b.value]);
	const mf = new Miniflare(
		convertV4MiniflareOptions({
			name: config.name,
			cf: false,
			host: '127.0.0.1',
			port: 0,
			modules: true,
			script: await readFile(new URL('bundle/index.js', output), 'utf8'),
			compatibilityDate: config.compatibilityDate,
			compatibilityFlags: config.compatibilityFlags,
			d1Databases: ['DB'],
			durableObjects: { SESSIONS: { className: 'DeviceSession', useSQLite: true }, HUBS: { className: 'HubSession', useSQLite: true }, ACCOUNTS: { className: 'AccountBudget', useSQLite: true } },
			assets: {
				directory: fileURLToPath(new URL('assets/', output)),
				binding: 'ASSETS',
				assetConfig: { not_found_handling: config.assets.notFoundHandling },
				run_worker_first: config.assets.runWorkerFirst,
				routerConfig: { has_user_worker: true },
			},
			bindings: {
				...Object.fromEntries(text),
				...(version && { VERSION: version }),
				CLERK_PUBLISHABLE_KEY: encodePublishableKey(CLERK_HOST),
				CREDENTIALS_KEY: randomBytes(32).toString('base64'),
				GUEST_TOKEN_SECRET: randomBytes(32).toString('hex'),
			},
			outboundService: outbound,
		}),
	);
	const origin = (await mf.ready).origin;
	const db = await mf.getD1Database('DB');
	await migrate(db);

	const browser = await chromium.launch();
	const errors = [];
	const urls = [];

	/** A person on a touch phone. Without `user` nobody is signed in, and Clerk signs in as `signsInAs`. */
	async function person({ user = null, signsInAs = null, ttlSeconds = 60 } = {}) {
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			isMobile: true,
			locale: 'es-ES',
			serviceWorkers: 'block',
		});
		await context.exposeFunction('__token', (sub, azp) => clerk.mintToken({ sub, azp, ttlSeconds }));
		await context.addInitScript((id) => {
			if (id && !localStorage.getItem('clerk-user')) localStorage.setItem('clerk-user', id);
		}, user);
		await context.route(`https://${CLERK_HOST}/**`, (route) =>
			route.fulfill({
				contentType: 'text/javascript',
				headers: { 'access-control-allow-origin': '*' },
				body: route.request().url().includes('/ui@1/')
					? 'window.__internal_ClerkUICtor = class {}'
					: `(${standInClerk})(${JSON.stringify(signsInAs)})`,
			}),
		);
		const page = await context.newPage();
		page.setDefaultTimeout(8000);
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('request', (r) => urls.push(r.url()));
		page.on('websocket', (ws) => urls.push(ws.url()));
		return page;
	}

	return {
		origin,
		person,
		providers,
		errors,
		urls,
		unexpected,
		/** What reached the shocker: `shock 20`, or `stop` for the end command and for the vibration at 0. */
		sent: () => providers.commands.map((c) => (c.intensity === 0 ? 'stop' : `${c.mode} ${c.intensity}`)),
		async close() {
			await browser.close();
			await mf.dispose();
			await providers.close();
		},
	};
}

/** Runs in the page in place of Clerk's script: one button signs in as `signsInAs`. */
function standInClerk(signsInAs) {
	const id = localStorage.getItem('clerk-user');
	window.Clerk = {
		user: id ? { id } : null,
		isSignedIn: !!id,
		session: id ? { getToken: () => window.__token(id, location.origin) } : null,
		async load(options) {
			if (!options?.ui?.ClerkUI) throw new Error('Clerk was not loaded with Ui components');
		},
		mountSignIn(el) {
			const button = document.createElement('button');
			button.textContent = 'Entrar';
			button.onclick = () => {
				localStorage.setItem('clerk-user', signsInAs);
				location.reload();
			};
			el.append(button);
		},
		addListener() {},
		async signOut() {
			localStorage.removeItem('clerk-user');
			location.reload();
		},
	};
}

/** Real touches, several fingers at once. */
export async function fingers(page) {
	const cdp = await page.context().newCDPSession(page);
	const down = new Map();
	const send = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, p]) => ({ id, ...p })) });
	return {
		async down(id, locator) {
			await locator.waitFor();
			const box = await locator.boundingBox();
			down.set(id, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
			await send('touchStart');
		},
		async up(id) {
			down.delete(id);
			await send('touchEnd');
		},
	};
}

/** Unfolds the modes and takes one. */
export async function pick(page, mode) {
	await page.getByRole('button', { name: /^Modo: / }).tap();
	await page.locator('.stack').getByRole('button', { name: mode, exact: true }).tap();
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(check, what, ms = 8000) {
	for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await check()) return;
	throw new Error(`Timed out waiting for ${what}`);
}
