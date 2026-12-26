import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { createProvidersServer, DEFAULT_OPENSHOCK, DEFAULT_PISHOCK } from '../providers.mjs';

const PISHOCK_HEADERS = {
	'x-pishock-api-key': DEFAULT_PISHOCK.apiKey,
	'x-pishock-userid': DEFAULT_PISHOCK.username,
	'content-type': 'application/json',
};

const OPENSHOCK_HEADERS = {
	'open-shock-token': DEFAULT_OPENSHOCK.token,
	'user-agent': 'ConCurrent-Test/1.0',
	'content-type': 'application/json',
};

describe('e2e fake providers — PiShock Public API v1', () => {
	let clockMs = 1_700_000_000_000;
	const fake = createProvidersServer({ now: () => clockMs });
	let baseUrl;

	before(async () => {
		const info = await fake.listen(0);
		baseUrl = info.pishockUrl;
	});

	beforeEach(() => {
		clockMs = 1_700_000_000_000;
		fake.reset();
	});

	after(() => fake.close());

	test('GET /Account, /Shockers, /Shockers/{id}, and /Share/GetShared require valid auth and return spec shapes', async () => {
		const unauth = await fetch(`${baseUrl}/Account`);
		assert.equal(unauth.status, 401);

		const badUser = await fetch(`${baseUrl}/Account`, {
			headers: { 'x-pishock-api-key': DEFAULT_PISHOCK.apiKey, 'x-pishock-userid': 'wrong' },
		});
		assert.equal(badUser.status, 401);

		const account = await fetch(`${baseUrl}/Account`, { headers: PISHOCK_HEADERS });
		assert.equal(account.status, 200);
		assert.equal((await account.json()).UserId, DEFAULT_PISHOCK.userId);

		const owned = await fetch(`${baseUrl}/Shockers`, { headers: PISHOCK_HEADERS });
		assert.equal(owned.status, 200);
		const ownedBody = await owned.json();
		assert.equal(ownedBody.length, 1);
		assert.equal(ownedBody[0].ShockerId, 101);
		assert.equal(ownedBody[0].IsV3, true);

		const byId = await fetch(`${baseUrl}/Shockers/101`, { headers: PISHOCK_HEADERS });
		assert.equal(byId.status, 200);
		assert.equal((await byId.json())[0].Name, 'PiShock Owned 1');

		const missing = await fetch(`${baseUrl}/Shockers/999`, { headers: PISHOCK_HEADERS });
		assert.equal(missing.status, 404);

		const shared = await fetch(`${baseUrl}/Share/GetShared`, { headers: PISHOCK_HEADERS });
		assert.equal(shared.status, 200);
		assert.equal((await shared.json())[0].ShareCode, 'SHARE-CODE-1');
	});

	test('POST /Shockers/OperateById and OperateByShare validate strictly and record commands with timestamps', async () => {
		const body = {
			AgentName: 'ConCurrent',
			Operation: 1,
			Intensity: 35,
			Duration: 1000,
			IntensityAsPercentage: false,
		};

		const okOwned = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify(body),
		});
		assert.equal(okOwned.status, 204);

		clockMs += 1000;
		const okShare = await fetch(`${baseUrl}/Shockers/OperateByShare/SHARE-CODE-1`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify({ ...body, Operation: 0, Intensity: 50, Duration: 500 }),
		});
		assert.equal(okShare.status, 204);

		assert.equal(fake.commands.length, 2);
		assert.deepEqual(fake.commands[0], {
			at: 1_700_000_000_000,
			provider: 'pishock',
			endpoint: '/Shockers/OperateById/101',
			target: 'shocker:101',
			operation: 1,
			mode: 'vibrate',
			intensity: 35,
			durationMs: 1000,
			agentName: 'ConCurrent',
			status: 204,
		});
		assert.equal(fake.commands[1].at, 1_700_000_001_000);
		assert.equal(fake.commands[1].target, 'share:SHARE-CODE-1');
		assert.equal(fake.commands[1].mode, 'shock');

		// Strict validation: wrong content-type, unknown property, intensity/duration bounds
		const badCt = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: { ...PISHOCK_HEADERS, 'content-type': 'text/plain' },
			body: JSON.stringify(body),
		});
		assert.equal(badCt.status, 415);

		const extraField = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify({ ...body, UnknownKey: true }),
		});
		assert.equal(extraField.status, 400);

		const tooShort = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify({ ...body, Duration: 15 }),
		});
		assert.equal(tooShort.status, 416);

		const tooIntense = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify({ ...body, Intensity: 101 }),
		});
		assert.equal(tooIntense.status, 412);

		// Share limit checks
		const overShareLimit = await fetch(`${baseUrl}/Shockers/OperateByShare/SHARE-CODE-1`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: JSON.stringify({ ...body, Intensity: 90 }),
		});
		assert.equal(overShareLimit.status, 412);
	});

	test('PiShock supports offline, firmware/mode errors, delays, and forced status codes', async () => {
		const validBody = JSON.stringify({
			AgentName: 'ConCurrent',
			Operation: 1,
			Intensity: 10,
			Duration: 1000,
			IntensityAsPercentage: false,
		});

		fake.configure('pishock', { offline: true });
		const offlineRes = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: validBody,
		});
		assert.equal(offlineRes.status, 503);

		fake.configure('pishock', { offline: false });
		fake.state.pishock.owned[0].IsV3 = false;
		const oldFw = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: validBody,
		});
		assert.equal(oldFw.status, 406);

		fake.state.pishock.owned[0].IsV3 = true;
		fake.queueNext('pishock', { status: 500, delayMs: 40 });
		const t0 = Date.now();
		const forced = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: validBody,
		});
		assert.equal(forced.status, 500);
		assert.ok(Date.now() - t0 >= 30);

		// Next request succeeds normally once one-shot override is consumed
		const recovered = await fetch(`${baseUrl}/Shockers/OperateById/101`, {
			method: 'POST',
			headers: PISHOCK_HEADERS,
			body: validBody,
		});
		assert.equal(recovered.status, 204);
	});
});

describe('e2e fake providers — OpenShock API', () => {
	let clockMs = 1_700_000_000_000;
	const fake = createProvidersServer({ now: () => clockMs });
	let baseUrl;
	const ownedId = DEFAULT_OPENSHOCK.own[0].shockers[0].id;
	const ownedHubId = DEFAULT_OPENSHOCK.own[0].id;
	const sharedId = DEFAULT_OPENSHOCK.shared[0].devices[0].shockers[0].id;

	before(async () => {
		const info = await fake.listen(0);
		baseUrl = info.openshockUrl;
	});

	beforeEach(() => {
		clockMs = 1_700_000_000_000;
		fake.reset();
	});

	after(() => fake.close());

	test('requires non-empty User-Agent and valid OpenShockToken / Open-Shock-Token header', async () => {
		const noToken = await fetch(`${baseUrl}/2/tokens/self`, {
			headers: { 'user-agent': 'ConCurrent-Test/1.0' },
		});
		assert.equal(noToken.status, 401);
		assert.match(noToken.headers.get('content-type') ?? '', /application\/problem\+json/);

		const blankUa = await fetch(`${baseUrl}/2/tokens/self`, {
			headers: { 'open-shock-token': DEFAULT_OPENSHOCK.token, 'user-agent': '   ' },
		});
		assert.equal(blankUa.status, 403);

		const self = await fetch(`${baseUrl}/2/tokens/self`, { headers: OPENSHOCK_HEADERS });
		assert.equal(self.status, 200);
		const selfBody = await self.json();
		assert.deepEqual(selfBody.permissions, ['shockers.use']);
		assert.equal(selfBody.shockerControl.paused, false);
	});

	test('lists own/shared shockers, rejects shared on GET /1/shockers/{id}, and reflects online/offline on LCG', async () => {
		const own = await fetch(`${baseUrl}/1/shockers/own`, { headers: OPENSHOCK_HEADERS });
		assert.equal(own.status, 200);
		assert.equal((await own.json()).data[0].shockers[0].id, ownedId);

		const shared = await fetch(`${baseUrl}/1/shockers/shared`, { headers: OPENSHOCK_HEADERS });
		assert.equal(shared.status, 200);
		assert.equal((await shared.json()).data[0].devices[0].shockers[0].id, sharedId);

		const byId = await fetch(`${baseUrl}/1/shockers/${ownedId}`, { headers: OPENSHOCK_HEADERS });
		assert.equal(byId.status, 200);
		assert.equal((await byId.json()).data.device, ownedHubId);

		const sharedById = await fetch(`${baseUrl}/1/shockers/${sharedId}`, { headers: OPENSHOCK_HEADERS });
		assert.equal(sharedById.status, 404);

		const lcgOnline = await fetch(`${baseUrl}/2/devices/${ownedHubId}/lcg`, { headers: OPENSHOCK_HEADERS });
		assert.equal(lcgOnline.status, 200);
		assert.equal((await lcgOnline.json()).port, 443);

		fake.configure('openshock', { offline: true });
		const lcgOffline = await fetch(`${baseUrl}/2/devices/${ownedHubId}/lcg`, { headers: OPENSHOCK_HEADERS });
		assert.equal(lcgOffline.status, 404);
		assert.equal((await lcgOffline.json()).type, 'Device.NotOnline');
	});

	test('POST /2/shockers/control validates strictly, records commands, and enforces permissions and paused state', async () => {
		const controlReq = {
			shocks: [{ id: ownedId, type: 'Vibrate', intensity: 40, duration: 1200, exclusive: false }],
			customName: 'ConCurrent',
		};
		const ok = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify(controlReq),
		});
		assert.equal(ok.status, 200);
		assert.deepEqual(await ok.json(), { message: 'Successfully sent control messages' });
		assert.equal(fake.commands.length, 1);
		assert.equal(fake.commands[0].type, 'Vibrate');
		assert.equal(fake.commands[0].durationMs, 1200);

		// Duration < 300 ms rejected
		const tooShort = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify({ shocks: [{ id: ownedId, type: 'Vibrate', intensity: 10, duration: 299 }] }),
		});
		assert.equal(tooShort.status, 400);

		// Missing shockers.use permission -> 403
		fake.configure('openshock', { permissions: [] });
		const noPerm = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify(controlReq),
		});
		assert.equal(noPerm.status, 403);

		// Paused shocker -> 412 for Vibrate, 200 for Stop
		fake.configure('openshock', { permissions: ['shockers.use'] });
		fake.state.openshock.own[0].shockers[0].isPaused = true;
		const paused = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify(controlReq),
		});
		assert.equal(paused.status, 412);

		const stopPaused = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify({
				shocks: [{ id: ownedId, type: 'Stop', intensity: 0, duration: 300, exclusive: true }],
			}),
		});
		assert.equal(stopPaused.status, 200);
	});

	test('enforces OpenShock 120 req/min sliding-window rate limit across 6x10s segments including Stop', async () => {
		const payload = JSON.stringify({
			shocks: [{ id: ownedId, type: 'Vibrate', intensity: 10, duration: 1200, exclusive: false }],
		});
		for (let i = 0; i < 120; i++) {
			const res = await fetch(`${baseUrl}/2/shockers/control`, {
				method: 'POST',
				headers: OPENSHOCK_HEADERS,
				body: payload,
			});
			assert.equal(res.status, 200, `request ${i + 1} should succeed`);
		}

		// 121st request (even a Stop) is rate-limited with 429 + Retry-After
		const stopBlocked = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify({
				shocks: [{ id: ownedId, type: 'Stop', intensity: 0, duration: 300, exclusive: true }],
			}),
		});
		assert.equal(stopBlocked.status, 429);
		assert.ok(Number(stopBlocked.headers.get('retry-after')) >= 1);

		// Advancing past the 60s window opens capacity again
		clockMs += 60_000;
		const recovered = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: payload,
		});
		assert.equal(recovered.status, 200);
	});

	test('admin endpoints expose recorded commands and allow runtime configuration and reset', async () => {
		const cfg = await fetch(`${baseUrl}/__admin/configure`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ next: { openshock: { status: 502 } } }),
		});
		assert.equal(cfg.status, 200);

		const failed = await fetch(`${baseUrl}/2/shockers/control`, {
			method: 'POST',
			headers: OPENSHOCK_HEADERS,
			body: JSON.stringify({ shocks: [{ id: ownedId, type: 'Sound', intensity: 10, duration: 500 }] }),
		});
		assert.equal(failed.status, 502);

		const log = await (await fetch(`${baseUrl}/__admin/commands`)).json();
		assert.equal(log.requests.length, 1);
		assert.equal(log.requests[0].status, 502);

		await fetch(`${baseUrl}/__admin/reset`, { method: 'POST' });
		const afterReset = await (await fetch(`${baseUrl}/__admin/commands`)).json();
		assert.equal(afterReset.requests.length, 0);
	});
});

describe('e2e fake providers — PiShock broker', () => {
	const fake = createProvidersServer();
	let url;
	before(async () => {
		url = (await fake.listen(0)).url.replace('http', 'ws') + '/v2';
	});
	after(() => fake.close());

	const ask = (query, message) =>
		new Promise((resolve, reject) => {
			const socket = new WebSocket(`${url}?${new URLSearchParams(query)}`);
			socket.onopen = () => socket.send(JSON.stringify(message));
			socket.onmessage = ({ data }) => (socket.close(), resolve(JSON.parse(data)));
			socket.onerror = reject;
		});
	const credentials = { Username: DEFAULT_PISHOCK.username, ApiKey: DEFAULT_PISHOCK.apiKey };
	const publish = (Target, id) => ({
		Operation: 'PUBLISH',
		PublishCommands: [{ Target, Body: { id, m: 'v', i: 20, d: 1000, r: true, l: { u: DEFAULT_PISHOCK.userId } } }],
	});

	test('publishes to the channel of a hub or a share, and refuses the rest', async () => {
		assert.equal((await ask(credentials, { Operation: 'PING' })).Message, 'PONG');
		assert.equal((await ask({ ...credentials, ApiKey: 'wrong' }, { Operation: 'PING' })).IsError, true);
		assert.equal((await ask(credentials, publish('c5001-ops', 101))).IsError, false);
		assert.equal((await ask(credentials, publish('c5002-sops-SHARE-CODE-1', 202))).IsError, false);
		assert.equal((await ask(credentials, publish('c5002-ops', 101))).IsError, true);
		assert.deepEqual(fake.commands.map((c) => c.target), ['shocker:101', 'share:SHARE-CODE-1', 'c5002-ops']);
	});
});
