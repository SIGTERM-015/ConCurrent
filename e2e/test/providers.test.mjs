import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createProvidersServer, DEFAULT_PISHOCK } from '../providers.mjs';

const HEADERS = { 'x-pishock-api-key': DEFAULT_PISHOCK.apiKey, 'x-pishock-userid': DEFAULT_PISHOCK.username, 'content-type': 'application/json' };
const COMMAND = { AgentName: 'ConCurrent', Operation: 1, Intensity: 35, Duration: 1000, IntensityAsPercentage: false };

let now;
const fake = createProvidersServer({ now: () => now });
let url;
before(async () => (url = await fake.listen()));
beforeEach(() => {
	now = 1_700_000_000_000;
	fake.reset();
});
after(() => fake.close());

const get = (path, headers = HEADERS) => fetch(url + path, { headers });
/** The status of a command to a shocker of the account, or to `path`. */
const send = async (change, path = 'OperateById/101', headers = HEADERS) =>
	(await fetch(`${url}/Shockers/${path}`, { method: 'POST', headers, body: JSON.stringify({ ...COMMAND, ...change }) })).status;

test('says what the account has, only with its key and its user', async () => {
	assert.equal((await get('/Account', {})).status, 401);
	assert.equal((await get('/Account', { ...HEADERS, 'x-pishock-userid': 'wrong' })).status, 401);
	assert.equal((await (await get('/Account')).json()).UserId, DEFAULT_PISHOCK.userId);
	assert.deepEqual((await (await get('/Shockers')).json()).map((s) => s.ShockerId), [101]);
	assert.deepEqual((await (await get('/Share/GetShared')).json()).map((s) => s.ShareCode), ['SHARE-CODE-1']);
	assert.equal((await get('/Nothing')).status, 404);
});

test('takes commands for a shocker and for a share, and keeps them with their time', async () => {
	assert.equal(await send({}), 204);
	now += 1000;
	assert.equal(await send({ Operation: 0, Intensity: 50, Duration: 500 }, 'OperateByShare/SHARE-CODE-1'), 204);
	assert.deepEqual(fake.commands, [
		{ at: 1_700_000_000_000, endpoint: '/Shockers/OperateById/101', target: 'shocker:101', mode: 'vibrate', intensity: 35, durationMs: 1000, agentName: 'ConCurrent', status: 204 },
		{ at: 1_700_000_001_000, endpoint: '/Shockers/OperateByShare/SHARE-CODE-1', target: 'share:SHARE-CODE-1', mode: 'shock', intensity: 50, durationMs: 500, agentName: 'ConCurrent', status: 204 },
	]);
});

test('refuses what the API would refuse', async () => {
	assert.equal(await send({}, 'OperateById/101', { ...HEADERS, 'content-type': 'text/plain' }), 415);
	assert.equal(await send({ UnknownKey: true }), 400);
	assert.equal(await send({ Operation: 3 }), 400);
	assert.equal(await send({ Duration: 15 }), 416);
	assert.equal(await send({ Intensity: 101 }), 412);
	assert.equal(await send({}, 'OperateById/999'), 404);
	assert.equal(await send({ Intensity: 90 }, 'OperateByShare/SHARE-CODE-1'), 412);
	assert.equal(await send({ Duration: 12_000 }, 'OperateByShare/SHARE-CODE-1'), 416);
	fake.configure({ offline: true });
	assert.equal(await send({}), 503);
	fake.configure({ offline: false, owned: [{ ...DEFAULT_PISHOCK.owned[0], IsV3: false }] });
	assert.equal(await send({}), 406);
	fake.configure({ status: 500 });
	assert.equal(await send({}), 500);
	fake.reset();
	assert.equal(await send({}), 204);
});

test('the broker publishes to the channel of a hub or a share, and refuses the rest', async () => {
	const ask = (query, message) =>
		new Promise((resolve, reject) => {
			const socket = new WebSocket(`${url.replace('http', 'ws')}/v2?${new URLSearchParams(query)}`);
			socket.onopen = () => socket.send(JSON.stringify(message));
			socket.onmessage = ({ data }) => (socket.close(), resolve(JSON.parse(data)));
			socket.onerror = reject;
		});
	const credentials = { Username: DEFAULT_PISHOCK.username, ApiKey: DEFAULT_PISHOCK.apiKey };
	const publish = (Target, id) => ({ Operation: 'PUBLISH', PublishCommands: [{ Target, Body: { id, m: 'v', i: 20, d: 1000, r: true, l: { u: DEFAULT_PISHOCK.userId } } }] });
	assert.equal((await ask(credentials, { Operation: 'PING' })).Message, 'PONG');
	assert.equal((await ask({ ...credentials, ApiKey: 'wrong' }, { Operation: 'PING' })).IsError, true);
	assert.equal((await ask(credentials, publish('c5001-ops', 101))).IsError, false);
	assert.equal((await ask(credentials, publish('c5002-sops-SHARE-CODE-1', 202))).IsError, false);
	assert.equal((await ask(credentials, publish('c5002-ops', 101))).IsError, true);
	assert.deepEqual(fake.commands.map((c) => c.target), ['shocker:101', 'share:SHARE-CODE-1', 'c5002-ops']);
	fake.configure({ status: 500 });
	assert.equal((await ask(credentials, publish('c5001-ops', 101))).IsError, true);
});
