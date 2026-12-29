// Local fake of PiShock, for the end-to-end tests: its Public API v1 (https://api.pishock.com, swagger/v1/swagger.json)
// and its real-time broker (wss://broker.pishock.com/v2).
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export const DEFAULT_PISHOCK = {
	apiKey: 'fake-pishock-api-key',
	username: 'fakeuser',
	userId: 1001,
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

/** What is wrong with the body of a command, as [status, why], or null. */
function problemOf(raw, contentType) {
	if (contentType?.split(';')[0].trim() !== 'application/json') return [415, 'Content-Type must be application/json'];
	let body;
	try {
		body = JSON.parse(raw);
	} catch {
		return [400, 'Malformed JSON body'];
	}
	const known = ['AgentName', 'Operation', 'Duration', 'Intensity', 'MinimumDuration', 'MinimumIntensity', 'IntensityAsPercentage'];
	const unknown = Object.keys(body).find((key) => !known.includes(key));
	if (unknown) return [400, `Unknown property: ${unknown}`];
	if (typeof body.AgentName !== 'string' || !body.AgentName) return [400, 'AgentName must be a non-empty string'];
	if (![0, 1, 2].includes(body.Operation)) return [400, 'Operation must be 0 (Shock), 1 (Vibrate), or 2 (Beep)'];
	if (!Number.isInteger(body.Intensity) || !Number.isInteger(body.Duration)) return [400, 'Intensity and Duration must be integers'];
	if (!['undefined', 'boolean'].includes(typeof body.IntensityAsPercentage)) return [400, 'IntensityAsPercentage must be a boolean'];
	if (body.Intensity < 0 || body.Intensity > 100) return [412, 'Intensity out of bounds (0..100)'];
	if (body.Duration < 16 || body.Duration > 15_000) return [416, 'Duration out of bounds (16..15000 ms)'];
	return null;
}

export function createProvidersServer({ now = Date.now } = {}) {
	/** `status` is the answer to everything, when it is not null. */
	const initialState = () => ({ ...structuredClone(DEFAULT_PISHOCK), status: null, offline: false });
	let state = initialState();
	/** Every command that got here, refused ones too. */
	const commands = [];

	/** The status, and what goes with it. */
	function answer(method, path, headers, raw) {
		if (state.status !== null) return [state.status];
		if (headers['x-pishock-api-key'] !== state.apiKey || ![state.username, String(state.userId)].includes(headers['x-pishock-userid'])) return [401];
		if (method === 'GET' && path === '/Account') return [200, { UserId: state.userId, Username: state.username }];
		if (method === 'GET' && path === '/Shockers') return state.owned.length ? [200, state.owned] : [404];
		if (method === 'GET' && path === '/Share/GetShared') return [200, state.shared];
		const [, by, code] = /^\/Shockers\/OperateBy(Id|Share)\/([^/]+)$/.exec(path) ?? [];
		if (method !== 'POST' || !by) return [404];
		const problem = problemOf(raw, headers['content-type']);
		if (problem) return [problem[0], { error: problem[1] }];
		const { AgentName, Operation, Intensity, Duration } = JSON.parse(raw);
		const id = decodeURIComponent(code);
		const status = statusOf(by === 'Id' ? state.owned.find((s) => String(s.ShockerId) === id) : state.shared.find((s) => s.ShareCode === id), { Operation, Intensity, Duration });
		commands.push({ at: now(), endpoint: path, target: `${by === 'Id' ? 'shocker' : 'share'}:${id}`, mode: ['shock', 'vibrate', 'sound'][Operation], intensity: Intensity, durationMs: Duration, agentName: AgentName, status });
		return [status];
	}
	function statusOf(target, { Operation, Intensity, Duration }) {
		if (!target) return 404;
		if (!target.IsV3) return 406;
		if (target.Locked) return 410;
		if (state.offline || target.Paused || target.SharePaused) return 503;
		if (!target[['CanShock', 'CanVibrate', 'CanBeep'][Operation]]) return 405;
		if (Intensity > target.MaxIntensity) return 412;
		return Duration > target.MaxDuration ? 416 : 204;
	}

	const server = createServer(async (req, res) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const [status, body] = answer(req.method, new URL(req.url, 'http://127.0.0.1').pathname, req.headers, Buffer.concat(chunks).toString());
		res.writeHead(status, body && { 'content-type': 'application/json' });
		res.end(body && JSON.stringify(body));
	});

	// The broker, next to the HTTP API. A forced status fails here too.
	const broker = new WebSocketServer({ noServer: true });
	server.on('upgrade', (req, socket, head) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (url.pathname !== '/v2') return socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
		broker.handleUpgrade(req, socket, head, (ws) => ws.on('message', (data) => ws.send(JSON.stringify(answerBroker(url, String(data))))));
	});

	function answerBroker(url, OriginalCommand) {
		const failed = (ErrorCode, Message) => ({ ErrorCode, IsError: true, Message, OriginalCommand });
		const done = (Message) => ({ ErrorCode: null, IsError: false, Message, OriginalCommand });
		const { username, apiKey, userId, owned, shared, status } = state;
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
				at: now(),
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
		commands,
		configure: (patch) => void Object.assign(state, patch),
		reset() {
			state = initialState();
			commands.length = 0;
		},
		/** Its address. */
		async listen() {
			await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
			return `http://127.0.0.1:${server.address().port}`;
		},
		close() {
			for (const ws of broker.clients) ws.terminate();
			return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
		},
	};
}
