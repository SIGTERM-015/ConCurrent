// Local fake of both provider HTTP APIs:
// - PiShock Public API v1 (https://api.pishock.com, swagger/v1/swagger.json)
// - PiShock real-time broker (wss://broker.pishock.com/v2)
// - OpenShock API (https://api.openshock.app, openapi.json)
//
// Usable programmatically from Playwright or Node tests via `createProvidersServer(...)`, or from the command line:
//   node e2e/providers.mjs --port 4221
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_PISHOCK = {
	apiKey: 'fake-pishock-api-key',
	username: 'fakeuser',
	userId: 1001,
	token: 'fake-pishock-token',
	owned: [
		{
			HubId: 5001,
			ShockerId: 101,
			Name: 'PiShock Owned 1',
			IsV3: true,
			Paused: false,
			CanBeep: true,
			CanVibrate: true,
			CanShock: true,
			CanPause: true,
			MaxDuration: 15000,
			MaxIntensity: 100,
		},
	],
	shared: [
		{
			OwnerId: 2002,
			ClientId: 5002,
			Name: 'PiShock Shared 1',
			Type: 1,
			Id: 202,
			Paused: false,
			CanPause: false,
			OwnedBy: 'partner',
			MaxIntensity: 80,
			MaxDuration: 10000,
			SharePaused: false,
			CanHold: true,
			ShareId: 9001,
			CanBeep: true,
			CanShock: true,
			CanVibrate: true,
			ShareCode: 'SHARE-CODE-1',
			CanLog: true,
			CanCreateLinks: false,
			IsV3: true,
			Locked: false,
			Links: null,
		},
	],
};

export const DEFAULT_OPENSHOCK = {
	token: 'fake-openshock-token',
	tokenId: '00000000-0000-4000-8000-000000000001',
	tokenName: 'ConCurrent E2E',
	permissions: ['shockers.use'],
	tokenPaused: false,
	own: [
		{
			id: '11111111-1111-4111-8111-111111111111',
			name: 'OpenShock Hub 1',
			createdOn: '2026-01-01T00:00:00Z',
			online: true,
			lcg: { host: 'eu1-gateway.openshock.app', port: 443, pathPrefix: '', country: 'DE' },
			shockers: [
				{
					id: '22222222-2222-4222-8222-222222222222',
					rfId: 1234,
					model: 'CaiXianlin',
					name: 'OpenShock Owned 1',
					isPaused: false,
					createdOn: '2026-01-01T00:00:00Z',
					permissions: { vibrate: true, sound: true, shock: true, live: true },
					limits: { intensity: null, duration: null },
				},
			],
		},
	],
	shared: [
		{
			id: '33333333-3333-4333-8333-333333333333',
			name: 'partner',
			image: 'https://openshock.app/avatar.png',
			devices: [
				{
					id: '44444444-4444-4444-8444-444444444444',
					name: 'Partner Hub',
					online: true,
					lcg: { host: 'eu1-gateway.openshock.app', port: 443, pathPrefix: '', country: 'DE' },
					shockers: [
						{
							id: '55555555-5555-4555-8555-555555555555',
							name: 'OpenShock Shared 1',
							isPaused: false,
							permissions: { vibrate: true, sound: true, shock: true, live: false },
							limits: { intensity: 70, duration: 5000 },
						},
					],
				},
			],
		},
	],
};

function clone(value) {
	return structuredClone(value);
}

function sendJson(res, status, payload, contentType = 'application/json', extraHeaders = {}) {
	const body = JSON.stringify(payload);
	res.writeHead(status, { 'content-type': contentType, ...extraHeaders });
	res.end(body);
}

function sendProblem(res, status, type, title, detail, extraHeaders = {}) {
	sendJson(
		res,
		status,
		{ type, title, status, detail: detail ?? title, message: detail ?? title },
		'application/problem+json',
		extraHeaders,
	);
}

function sendEmpty(res, status, extraHeaders = {}) {
	res.writeHead(status, extraHeaders);
	res.end();
}

async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	return Buffer.concat(chunks).toString('utf8');
}

function isJsonContentType(header) {
	if (typeof header !== 'string') return false;
	const media = header.split(';')[0].trim().toLowerCase();
	return media === 'application/json' || /^application\/[a-z0-9.+-]+\+json$/.test(media);
}

/**
 * OpenShock sliding-window rate limiter: 120 requests per minute divided into 6 segments of 10 seconds
 * (matching `OpenShock/API` `RateLimitPartitions.cs`).
 */
class SlidingWindowLimiter {
	constructor({ limit = 120, windowMs = 60_000, segments = 6, now = () => Date.now() } = {}) {
		this.limit = limit;
		this.windowMs = windowMs;
		this.segments = segments;
		this.now = now;
		this.hits = [];
	}

	consume() {
		const t = this.now();
		const segMs = this.windowMs / this.segments;
		const currentBucket = Math.floor(t / segMs);
		const minBucket = currentBucket - (this.segments - 1);
		this.hits = this.hits.filter((b) => b >= minBucket);
		if (this.hits.length >= this.limit) {
			const oldestBucket = this.hits[0];
			const retryAtMs = (oldestBucket + this.segments) * segMs;
			const retryAfterSec = Math.max(1, Math.ceil((retryAtMs - t) / 1000));
			return { allowed: false, retryAfterSec, remaining: 0 };
		}
		this.hits.push(currentBucket);
		return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, this.limit - this.hits.length) };
	}

	reset() {
		this.hits = [];
	}
}

export function createProvidersServer(options = {}) {
	const clock = options.now ?? (() => Date.now());
	const initialState = () => ({
		pishock: {
			...clone(DEFAULT_PISHOCK),
			...(options.pishock ? clone(options.pishock) : {}),
			delayMs: 0,
			status: null,
			offline: false,
		},
		openshock: {
			...clone(DEFAULT_OPENSHOCK),
			...(options.openshock ? clone(options.openshock) : {}),
			delayMs: 0,
			status: null,
			offline: false,
		},
	});

	let state = initialState();
	const commands = [];
	const requests = [];
	const nextOverrides = { pishock: [], openshock: [] };
	const limiter = new SlidingWindowLimiter({
		limit: options.openshockRateLimit?.limit ?? 120,
		windowMs: options.openshockRateLimit?.windowMs ?? 60_000,
		segments: options.openshockRateLimit?.segments ?? 6,
		now: clock,
	});

	function reset() {
		state = initialState();
		commands.length = 0;
		requests.length = 0;
		nextOverrides.pishock.length = 0;
		nextOverrides.openshock.length = 0;
		limiter.reset();
	}

	function configure(provider, patch) {
		if (provider !== 'pishock' && provider !== 'openshock') {
			throw new Error(`Unknown provider: ${provider}`);
		}
		Object.assign(state[provider], patch);
	}

	function queueNext(provider, override) {
		if (provider !== 'pishock' && provider !== 'openshock') {
			throw new Error(`Unknown provider: ${provider}`);
		}
		nextOverrides[provider].push(override);
	}

	async function applyControls(provider, res) {
		const queued = nextOverrides[provider].shift() ?? null;
		const delayMs = queued?.delayMs ?? state[provider].delayMs ?? 0;
		if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
		const forcedStatus = queued?.status ?? state[provider].status;
		if (forcedStatus != null) {
			if (provider === 'openshock') {
				sendProblem(res, forcedStatus, 'Fake.ForcedStatus', `HTTP ${forcedStatus}`, queued?.detail ?? 'Injected failure');
			} else {
				sendEmpty(res, forcedStatus);
			}
			return { handled: true, status: forcedStatus };
		}
		return { handled: false, status: null };
	}

	function checkPiShockAuth(req) {
		const apiKey = req.headers['x-pishock-api-key'];
		const userId = req.headers['x-pishock-userid'];
		const token = req.headers['x-pishock-token'];
		const auth = req.headers['authorization'];
		if (typeof apiKey === 'string' && apiKey.length > 0) {
			if (apiKey !== state.pishock.apiKey) return { ok: false, status: 401 };
			const expectedUser = [String(state.pishock.userId), state.pishock.username];
			if (typeof userId !== 'string' || !expectedUser.includes(userId)) return { ok: false, status: 401 };
			return { ok: true };
		}
		if (typeof token === 'string' && token.length > 0) {
			if (token !== state.pishock.token) return { ok: false, status: 401 };
			const expectedUser = [String(state.pishock.userId), state.pishock.username];
			if (typeof userId !== 'string' || !expectedUser.includes(userId)) return { ok: false, status: 401 };
			return { ok: true };
		}
		if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
			if (auth.slice(7) !== state.pishock.token) return { ok: false, status: 401 };
			return { ok: true };
		}
		return { ok: false, status: 401 };
	}

	function validatePiShockOperateBody(raw, contentType) {
		if (!isJsonContentType(contentType)) {
			return { ok: false, status: 415, error: 'Content-Type must be application/json' };
		}
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return { ok: false, status: 400, error: 'Malformed JSON body' };
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { ok: false, status: 400, error: 'Body must be a JSON object' };
		}
		const allowedKeys = new Set([
			'AgentName',
			'Operation',
			'Duration',
			'Intensity',
			'MinimumDuration',
			'MinimumIntensity',
			'IntensityAsPercentage',
		]);
		for (const key of Object.keys(parsed)) {
			if (!allowedKeys.has(key)) {
				return { ok: false, status: 400, error: `Unknown property: ${key}` };
			}
		}
		if (typeof parsed.AgentName !== 'string' || parsed.AgentName.length === 0) {
			return { ok: false, status: 400, error: 'AgentName must be a non-empty string' };
		}
		if (!Number.isInteger(parsed.Operation) || ![0, 1, 2].includes(parsed.Operation)) {
			return { ok: false, status: 400, error: 'Operation must be 0 (Shock), 1 (Vibrate), or 2 (Beep)' };
		}
		if (!Number.isInteger(parsed.Intensity)) {
			return { ok: false, status: 400, error: 'Intensity must be an integer' };
		}
		if (!Number.isInteger(parsed.Duration)) {
			return { ok: false, status: 400, error: 'Duration must be an integer in milliseconds' };
		}
		if (parsed.IntensityAsPercentage !== undefined && typeof parsed.IntensityAsPercentage !== 'boolean') {
			return { ok: false, status: 400, error: 'IntensityAsPercentage must be a boolean' };
		}
		if (parsed.Intensity < 0 || parsed.Intensity > 100) {
			return { ok: false, status: 412, error: 'Intensity out of bounds (0..100)' };
		}
		if (parsed.Duration < 16 || parsed.Duration > 15_000) {
			return { ok: false, status: 416, error: 'Duration out of bounds (16..15000 ms)' };
		}
		return { ok: true, data: parsed };
	}

	async function handlePiShock(req, res, url) {
		const path = url.pathname;
		const method = req.method ?? 'GET';
		const at = clock();
		const reqEntry = { at, provider: 'pishock', method, path, status: 0 };
		requests.push(reqEntry);

		if (method === 'GET' && path === '/Health') {
			reqEntry.status = 204;
			return sendEmpty(res, 204);
		}

		const ctrl = await applyControls('pishock', res);
		if (ctrl.handled) {
			reqEntry.status = ctrl.status;
			return;
		}

		const auth = checkPiShockAuth(req);
		if (!auth.ok) {
			reqEntry.status = auth.status;
			return sendEmpty(res, auth.status);
		}

		if (method === 'GET' && path === '/Account') {
			reqEntry.status = 200;
			return sendJson(res, 200, {
				UserId: state.pishock.userId,
				Username: state.pishock.username,
				EmailAddresses: [{ EmailAddress: `${state.pishock.username}@example.test`, Confirmed: true }],
				OAuthLinks: [],
			});
		}

		if (method === 'GET' && path === '/Shockers') {
			const filterId = url.searchParams.get('ShockerId');
			let list = state.pishock.owned;
			if (filterId !== null) {
				if (!/^\d+$/.test(filterId)) {
					reqEntry.status = 400;
					return sendJson(res, 400, { error: 'ShockerId must be an integer' });
				}
				list = list.filter((s) => s.ShockerId === Number(filterId));
			}
			if (list.length === 0) {
				reqEntry.status = 404;
				return sendEmpty(res, 404);
			}
			reqEntry.status = 200;
			return sendJson(res, 200, list);
		}

		const shockerById = /^\/Shockers\/(\d+)$/.exec(path);
		if (method === 'GET' && shockerById) {
			const id = Number(shockerById[1]);
			const list = state.pishock.owned.filter((s) => s.ShockerId === id);
			if (list.length === 0) {
				reqEntry.status = 404;
				return sendEmpty(res, 404);
			}
			reqEntry.status = 200;
			return sendJson(res, 200, list);
		}

		if (method === 'GET' && path === '/Share/GetShared') {
			reqEntry.status = 200;
			return sendJson(res, 200, state.pishock.shared);
		}

		const opById = /^\/Shockers\/OperateById\/([^/]+)$/.exec(path);
		const opByShare = /^\/Shockers\/OperateByShare\/([^/]+)$/.exec(path);
		if (method === 'POST' && (opById || opByShare)) {
			const raw = await readBody(req);
			const validated = validatePiShockOperateBody(raw, req.headers['content-type']);
			if (!validated.ok) {
				reqEntry.status = validated.status;
				return sendJson(res, validated.status, { error: validated.error });
			}
			const body = validated.data;
			const modeName = body.Operation === 0 ? 'shock' : body.Operation === 1 ? 'vibrate' : 'sound';

			let target;
			let targetId;
			let isShare = false;
			if (opById) {
				if (!/^\d+$/.test(opById[1])) {
					reqEntry.status = 400;
					return sendJson(res, 400, { error: 'ShockerId must be an integer' });
				}
				targetId = `shocker:${opById[1]}`;
				target = state.pishock.owned.find((s) => s.ShockerId === Number(opById[1]));
			} else {
				const code = decodeURIComponent(opByShare[1]);
				targetId = `share:${code}`;
				isShare = true;
				target = state.pishock.shared.find((s) => s.ShareCode === code);
			}

			let status = 204;
			if (!target) status = 404;
			else if (!target.IsV3) status = 406;
			else if (isShare && target.Locked) status = 410;
			else if (state.pishock.offline || target.Paused || (isShare && target.SharePaused)) status = 503;
			else if (
				(body.Operation === 0 && target.CanShock === false) ||
				(body.Operation === 1 && target.CanVibrate === false) ||
				(body.Operation === 2 && target.CanBeep === false)
			) {
				status = 405;
			} else if (target.MaxIntensity != null && body.Intensity > target.MaxIntensity) {
				status = 412;
			} else if (target.MaxDuration != null && body.Duration > target.MaxDuration) {
				status = 416;
			}

			reqEntry.status = status;
			commands.push({
				at,
				provider: 'pishock',
				endpoint: path,
				target: targetId,
				operation: body.Operation,
				mode: modeName,
				intensity: body.Intensity,
				durationMs: body.Duration,
				agentName: body.AgentName,
				status,
			});
			return sendEmpty(res, status);
		}

		reqEntry.status = 404;
		return sendEmpty(res, 404);
	}

	function checkOpenShockHeaders(req) {
		const ua = req.headers['user-agent'];
		if (typeof ua !== 'string' || ua.trim().length === 0 || ua.length > 1024) {
			return { ok: false, status: 403, type: 'UserAgent.Missing', title: 'User-Agent header is required (1..1024 chars)' };
		}
		const token = req.headers['openshocktoken'] ?? req.headers['open-shock-token'];
		if (typeof token !== 'string' || token.length === 0 || token !== state.openshock.token) {
			return { ok: false, status: 401, type: 'Auth.InvalidToken', title: 'Invalid or missing OpenShock API token' };
		}
		return { ok: true };
	}

	function findOpenShockShocker(id) {
		for (const hub of state.openshock.own) {
			const found = hub.shockers.find((s) => s.id === id);
			if (found) return { shocker: found, device: hub, owned: true };
		}
		for (const owner of state.openshock.shared) {
			for (const hub of owner.devices) {
				const found = hub.shockers.find((s) => s.id === id);
				if (found) return { shocker: found, device: hub, owned: false };
			}
		}
		return null;
	}

	function findOpenShockDevice(deviceId) {
		for (const hub of state.openshock.own) {
			if (hub.id === deviceId) return hub;
		}
		for (const owner of state.openshock.shared) {
			for (const hub of owner.devices) {
				if (hub.id === deviceId) return hub;
			}
		}
		return null;
	}

	function validateOpenShockControlBody(raw, contentType) {
		if (!isJsonContentType(contentType)) {
			return { ok: false, status: 415, detail: 'Content-Type must be application/json' };
		}
		let parsed;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return { ok: false, status: 400, detail: 'Malformed JSON body' };
		}
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { ok: false, status: 400, detail: 'Body must be a JSON object' };
		}
		if (!Array.isArray(parsed.shocks) || parsed.shocks.length === 0) {
			return { ok: false, status: 400, detail: 'shocks must be a non-empty array' };
		}
		if (parsed.customName !== undefined && parsed.customName !== null) {
			if (typeof parsed.customName !== 'string' || parsed.customName.length > 64) {
				return { ok: false, status: 400, detail: 'customName must be null or a string of at most 64 characters' };
			}
		}
		for (let i = 0; i < parsed.shocks.length; i++) {
			const item = parsed.shocks[i];
			if (!item || typeof item !== 'object' || Array.isArray(item)) {
				return { ok: false, status: 400, detail: `shocks[${i}] must be an object` };
			}
			if (typeof item.id !== 'string' || !UUID_RE.test(item.id)) {
				return { ok: false, status: 400, detail: `shocks[${i}].id must be a UUID` };
			}
			if (!['Stop', 'Shock', 'Vibrate', 'Sound'].includes(item.type)) {
				return { ok: false, status: 400, detail: `shocks[${i}].type must be Stop, Shock, Vibrate, or Sound` };
			}
			if (!Number.isInteger(item.intensity) || item.intensity < 0 || item.intensity > 100) {
				return { ok: false, status: 400, detail: `shocks[${i}].intensity must be an integer 0..100` };
			}
			if (!Number.isInteger(item.duration) || item.duration < 300 || item.duration > 65_535) {
				return { ok: false, status: 400, detail: `shocks[${i}].duration must be an integer 300..65535` };
			}
			if (item.exclusive !== undefined && typeof item.exclusive !== 'boolean') {
				return { ok: false, status: 400, detail: `shocks[${i}].exclusive must be a boolean` };
			}
		}
		return { ok: true, data: parsed };
	}

	async function handleOpenShock(req, res, url) {
		const path = url.pathname;
		const method = req.method ?? 'GET';
		const at = clock();
		const reqEntry = { at, provider: 'openshock', method, path, status: 0 };
		requests.push(reqEntry);

		if (method === 'GET' && path === '/1') {
			reqEntry.status = 200;
			return sendJson(res, 200, { message: 'OpenShock Fake API', data: { version: 'fake-1.0' } });
		}

		const ctrl = await applyControls('openshock', res);
		if (ctrl.handled) {
			reqEntry.status = ctrl.status;
			return;
		}

		const auth = checkOpenShockHeaders(req);
		if (!auth.ok) {
			reqEntry.status = auth.status;
			return sendProblem(res, auth.status, auth.type, auth.title, auth.title);
		}

		if (method === 'GET' && path === '/2/tokens/self') {
			reqEntry.status = 200;
			return sendJson(res, 200, {
				id: state.openshock.tokenId,
				name: state.openshock.tokenName,
				createdOn: '2026-01-01T00:00:00Z',
				validUntil: null,
				lastUsed: new Date(at).toISOString(),
				permissions: state.openshock.permissions,
				shockerControl: {
					paused: state.openshock.tokenPaused,
					intensity: { min: 0, max: 100, mode: 'Reject' },
					duration: { min: 300, max: 65535, mode: 'Reject' },
				},
			});
		}

		if (method === 'GET' && path === '/1/shockers/own') {
			reqEntry.status = 200;
			const data = state.openshock.own.map(({ id, name, createdOn, shockers }) => ({
				id,
				name,
				createdOn,
				shockers,
			}));
			return sendJson(res, 200, { message: 'Successfully listed shockers', data });
		}

		if (method === 'GET' && path === '/1/shockers/shared') {
			reqEntry.status = 200;
			const data = state.openshock.shared.map(({ id, name, image, devices }) => ({
				id,
				name,
				image,
				devices: devices.map(({ id: did, name: dname, shockers }) => ({ id: did, name: dname, shockers })),
			}));
			return sendJson(res, 200, { message: 'Successfully listed shared shockers', data });
		}

		const shockerMatch = /^\/1\/shockers\/([^/]+)$/.exec(path);
		if (method === 'GET' && shockerMatch) {
			const id = shockerMatch[1];
			if (!UUID_RE.test(id)) {
				reqEntry.status = 400;
				return sendProblem(res, 400, 'Validation.InvalidUuid', 'Invalid shocker id', 'shockerId must be a UUID');
			}
			const found = findOpenShockShocker(id);
			// OpenShock GET /1/shockers/{id} only returns owned shockers (404 for shared-only).
			if (!found || !found.owned) {
				reqEntry.status = 404;
				return sendProblem(res, 404, 'Shocker.NotFound', 'Shocker not found', 'The shocker does not exist or you do not have access to it.');
			}
			reqEntry.status = 200;
			return sendJson(res, 200, {
				message: 'Successfully retrieved shocker',
				data: { ...found.shocker, device: found.device.id },
			});
		}

		const lcgMatch = /^\/2\/devices\/([^/]+)\/lcg$/.exec(path);
		if (method === 'GET' && lcgMatch) {
			const deviceId = lcgMatch[1];
			if (!UUID_RE.test(deviceId)) {
				reqEntry.status = 400;
				return sendProblem(res, 400, 'Validation.InvalidUuid', 'Invalid device id', 'deviceId must be a UUID');
			}
			const device = findOpenShockDevice(deviceId);
			if (!device || state.openshock.offline || !device.online) {
				reqEntry.status = 404;
				return sendProblem(res, 404, 'Device.NotOnline', 'Device not online', 'Device does not exist or is not online');
			}
			reqEntry.status = 200;
			return sendJson(res, 200, device.lcg);
		}

		if (method === 'POST' && path === '/2/shockers/control') {
			const raw = await readBody(req);
			const validated = validateOpenShockControlBody(raw, req.headers['content-type']);
			if (!validated.ok) {
				reqEntry.status = validated.status;
				return sendProblem(res, validated.status, 'Validation.InvalidBody', 'Invalid control request', validated.detail);
			}
			const body = validated.data;

			// Rate limit applies to all control requests, including Stop (per OpenShock/API).
			const rate = limiter.consume();
			if (!rate.allowed) {
				reqEntry.status = 429;
				for (const item of body.shocks) {
					commands.push({
						at,
						provider: 'openshock',
						endpoint: path,
						target: item.id,
						type: item.type,
						mode: item.type.toLowerCase(),
						intensity: item.intensity,
						durationMs: item.duration,
						exclusive: item.exclusive ?? false,
						customName: body.customName ?? null,
						status: 429,
					});
				}
				return sendProblem(
					res,
					429,
					'RateLimit.Exceeded',
					'Too Many Requests',
					'OpenShock user control rate limit (120 req/min) exceeded',
					{ 'retry-after': String(rate.retryAfterSec) },
				);
			}

			if (!state.openshock.permissions.includes('shockers.use')) {
				reqEntry.status = 403;
				for (const item of body.shocks) {
					commands.push({
						at,
						provider: 'openshock',
						endpoint: path,
						target: item.id,
						type: item.type,
						mode: item.type.toLowerCase(),
						intensity: item.intensity,
						durationMs: item.duration,
						exclusive: item.exclusive ?? false,
						customName: body.customName ?? null,
						status: 403,
					});
				}
				return sendProblem(res, 403, 'Token.MissingPermission', 'Forbidden', 'Token lacks shockers.use permission');
			}

			if (state.openshock.tokenPaused) {
				reqEntry.status = 412;
				for (const item of body.shocks) {
					commands.push({
						at,
						provider: 'openshock',
						endpoint: path,
						target: item.id,
						type: item.type,
						mode: item.type.toLowerCase(),
						intensity: item.intensity,
						durationMs: item.duration,
						exclusive: item.exclusive ?? false,
						customName: body.customName ?? null,
						status: 412,
					});
				}
				return sendProblem(res, 412, 'Token.Paused', 'Precondition Failed', 'Token shocker control is paused');
			}

			let responseStatus = 200;
			let errorProblem = null;
			for (const item of body.shocks) {
				const found = findOpenShockShocker(item.id);
				if (!found) {
					responseStatus = 404;
					errorProblem = { type: 'Shocker.NotFound', title: 'Not Found', detail: `Shocker ${item.id} not found` };
					break;
				}
				if (found.shocker.isPaused && item.type !== 'Stop') {
					responseStatus = 412;
					errorProblem = { type: 'Shocker.Paused', title: 'Precondition Failed', detail: `Shocker ${item.id} is paused` };
					break;
				}
				if (item.type !== 'Stop') {
					const permKey = item.type.toLowerCase();
					if (found.shocker.permissions?.[permKey] === false) {
						responseStatus = 403;
						errorProblem = { type: 'Shocker.PermissionDenied', title: 'Forbidden', detail: `Mode ${item.type} is disabled` };
						break;
					}
					if (found.shocker.limits?.intensity != null && item.intensity > found.shocker.limits.intensity) {
						responseStatus = 403;
						errorProblem = { type: 'Shocker.LimitExceeded', title: 'Forbidden', detail: 'Intensity exceeds shocker limit' };
						break;
					}
					if (found.shocker.limits?.duration != null && item.duration > found.shocker.limits.duration) {
						responseStatus = 403;
						errorProblem = { type: 'Shocker.LimitExceeded', title: 'Forbidden', detail: 'Duration exceeds shocker limit' };
						break;
					}
				}
			}

			reqEntry.status = responseStatus;
			for (const item of body.shocks) {
				commands.push({
					at,
					provider: 'openshock',
					endpoint: path,
					target: item.id,
					type: item.type,
					mode: item.type.toLowerCase(),
					intensity: item.intensity,
					durationMs: item.duration,
					exclusive: item.exclusive ?? false,
					customName: body.customName ?? null,
					status: responseStatus,
				});
			}
			if (errorProblem) {
				return sendProblem(res, responseStatus, errorProblem.type, errorProblem.title, errorProblem.detail);
			}
			return sendJson(res, 200, { message: 'Successfully sent control messages' });
		}

		reqEntry.status = 404;
		return sendProblem(res, 404, 'NotFound', 'Not Found', `Unknown endpoint ${method} ${path}`);
	}

	async function handleAdmin(req, res, url) {
		const path = url.pathname;
		const method = req.method ?? 'GET';
		if (method === 'GET' && path === '/__admin/commands') {
			return sendJson(res, 200, { commands, requests });
		}
		if (method === 'POST' && path === '/__admin/reset') {
			reset();
			return sendJson(res, 200, { ok: true });
		}
		if (method === 'POST' && path === '/__admin/configure') {
			const raw = await readBody(req);
			let body;
			try {
				body = JSON.parse(raw);
			} catch {
				return sendJson(res, 400, { error: 'Malformed JSON' });
			}
			if (body.pishock) configure('pishock', body.pishock);
			if (body.openshock) configure('openshock', body.openshock);
			if (body.next?.pishock) queueNext('pishock', body.next.pishock);
			if (body.next?.openshock) queueNext('openshock', body.next.openshock);
			return sendJson(res, 200, { ok: true });
		}
		return sendJson(res, 404, { error: 'Unknown admin route' });
	}

	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		const p = url.pathname;
		try {
			if (p.startsWith('/__admin/')) return await handleAdmin(req, res, url);
			if (p === '/1' || p.startsWith('/1/') || p.startsWith('/2/')) {
				return await handleOpenShock(req, res, url);
			}
			if (
				p === '/Health' ||
				p === '/Account' ||
				p.startsWith('/Shockers') ||
				p.startsWith('/Share/')
			) {
				return await handlePiShock(req, res, url);
			}
			return sendJson(res, 404, { error: `Unknown route ${req.method} ${p}` });
		} catch (error) {
			return sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
		}
	});

	// The broker, next to the HTTP API. `configure('pishock', { broker: false })` turns it off, and a forced status
	// fails here too.
	const broker = new WebSocketServer({ noServer: true });
	server.on('upgrade', (req, socket, head) => {
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		if (url.pathname !== '/v2' || state.pishock.broker === false) return socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
		broker.handleUpgrade(req, socket, head, (ws) => ws.on('message', (data) => ws.send(JSON.stringify(answerBroker(url, String(data))))));
	});

	function answerBroker(url, OriginalCommand) {
		const failed = (ErrorCode, Message) => ({ ErrorCode, IsError: true, Message, OriginalCommand });
		const done = (Message) => ({ ErrorCode: null, IsError: false, Message, OriginalCommand });
		const { username, apiKey, userId, owned, shared, status } = state.pishock;
		if (url.searchParams.get('Username') !== username || url.searchParams.get('ApiKey') !== apiKey)
			return failed('AUTH_ERROR', 'Not authorized.');
		const message = JSON.parse(OriginalCommand);
		if (message.Operation === 'PING') return done('PONG');
		if (message.Operation !== 'PUBLISH') return failed('UNKNOWN', 'Unknown operation.');
		for (const { Target, Body } of message.PublishCommands) {
			const own = owned.find((s) => Target === `c${s.HubId}-ops` && Body.id === s.ShockerId);
			const share = shared.find((s) => Target === `c${s.ClientId}-sops-${s.ShareCode}` && Body.id === s.Id);
			const mode = { s: 'shock', v: 'vibrate', b: 'sound', e: 'stop' }[Body.m];
			const valid = mode && Number.isInteger(Body.i) && Number.isInteger(Body.d) && Body.r === true && Body.l?.u === userId;
			const refused = status != null || !valid || !(own || share);
			commands.push({
				at: clock(),
				provider: 'pishock',
				endpoint: 'broker',
				target: own ? `shocker:${own.ShockerId}` : share ? `share:${share.ShareCode}` : Target,
				mode,
				intensity: Body.i,
				durationMs: Body.d,
				status: refused ? 'error' : 'published',
			});
			if (refused) return failed('PERMISSION_DENIED', 'Not allowed.');
		}
		return done('Publish successful.');
	}

	return {
		server,
		commands,
		requests,
		get state() {
			return state;
		},
		configure,
		queueNext,
		reset,
		resetRateLimit: () => limiter.reset(),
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
			const baseUrl = `http://${host}:${actualPort}`;
			return { host, port: actualPort, url: baseUrl, pishockUrl: baseUrl, openshockUrl: baseUrl };
		},
		close() {
			for (const ws of broker.clients) ws.terminate();
			return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
		},
	};
}

function parseCliArgs(argv) {
	let port = 4221;
	let host = '127.0.0.1';
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--port' && argv[i + 1]) {
			port = Number(argv[++i]);
		} else if (argv[i].startsWith('--port=')) {
			port = Number(argv[i].slice('--port='.length));
		} else if (argv[i] === '--host' && argv[i + 1]) {
			host = argv[++i];
		} else if (argv[i].startsWith('--host=')) {
			host = argv[i].slice('--host='.length);
		}
	}
	if (!Number.isInteger(port) || port < 0 || port > 65535) {
		throw new Error(`Invalid --port value: ${port}`);
	}
	return { host, port };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { host, port } = parseCliArgs(process.argv.slice(2));
	const fake = createProvidersServer();
	const info = await fake.listen(port, host);
	console.log(`Fake providers listening on ${info.url}`);
	console.log(`  PISHOCK_BASE_URL=${info.pishockUrl}`);
	console.log(`  OPENSHOCK_BASE_URL=${info.openshockUrl}`);
	console.log(`  Admin: GET ${info.url}/__admin/commands | POST ${info.url}/__admin/configure | POST ${info.url}/__admin/reset`);
	const shutdown = () => fake.close().then(() => process.exit(0));
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);
}
