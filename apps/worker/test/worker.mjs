import { createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare, Response as WorkerResponse, WebSocketPair } from 'miniflare';
import { expect } from 'vitest';
import { migrate } from './migrate.mjs';

const host = 'identity.test';
export const issuer = 'https://' + host;
export const publishableKey = 'pk_test_' + Buffer.from(host + '$').toString('base64');
export const origin = 'https://worker.test';
export const base = origin + '/api/v1';
export const uuid = '11111111-2222-4333-8444-555555555555';
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'local', alg: 'RS256', use: 'sig' };
export const json64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** As the page of `origin` gets it from Clerk. */
export function token(sub, claims = {}) {
  const input =
    json64({ alg: 'RS256', kid: 'local' }) +
    '.' +
    json64({ iss: issuer, sub, azp: origin, exp: Math.floor(Date.now() / 1000) + 600, ...claims });
  return input + '.' + sign('sha256', Buffer.from(input), keys.privateKey).toString('base64url');
}

const openShockType = { Stop: 'stop', Shock: 'shock', Vibrate: 'vibrate', Sound: 'sound' };

// Nothing leaves a Worker before its writes are on disk. The tests measure milliseconds, so their files stay in
// memory where that is possible, away from whatever else the disk is doing.
if (existsSync('/dev/shm')) process.env.TMPDIR = '/dev/shm';

/** The built Worker in the real runtime, with a scripted provider behind it. */
export async function startWorker(extraBindings = {}) {
  const log = [];
  const provider = {
    /** Every request that reached a provider: { at, mode, intensity, ms } for output, { at, mode: 'stop' } for stops. */
    calls: [],
    delay: 0,
    /** Return { before } or { after } to delay a call before or after it arrives. */
    delayOf: null,
    jwksDown: false,
    /** Return a status code to refuse a call. */
    refuse: () => undefined,
    /** The shockers of others that PiShock lists. */
    shares: [],
    /** What OpenShock says about its hub: 404 while it is offline. */
    gateway: 200,
    /** How often that was asked. */
    looks: 0,
    /** When each request reached OpenShock, whatever it was for: all of them count for its limit. */
    requests: [],
    jwksReads: 0,
    /** Pushes that reached a browser's service, what it answers, and where it sends whoever asks. */
    pushes: [],
    pushStatus: 201,
    pushTo: null,
    /** What servers of others say, such as integrations about themselves: a function of the request per address. `reads` has every address that was asked for. */
    documents: {},
    reads: [],
    /** PiShock's real-time broker. `down` refuses connections, `silent` never answers, `error` answers with one. */
    broker: 'down',
    /** Open broker connections, as { close() }. */
    brokers: new Set(),
    reset() {
      for (const socket of provider.brokers) socket.close();
      Object.assign(provider, { pushes: [], pushStatus: 201, pushTo: null, broker: 'down', gateway: 200, shares: [], looks: 0, requests: [], calls: [], delay: 0, delayOf: null, jwksDown: false, refuse: () => undefined });
    },
    modes: () => provider.calls.map((c) => c.mode),
  };
  const letters = { s: 'shock', v: 'vibrate', b: 'sound', e: 'stop' };
  function openBroker(url) {
    if (provider.broker === 'down') return new Response(null, { status: 503 });
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    const socket = { close: () => (provider.brokers.delete(socket), server.close(1011)) };
    provider.brokers.add(socket);
    const answer = (IsError, Message) => server.send(JSON.stringify({ ErrorCode: IsError ? 'PERMISSION_ERROR' : null, IsError, Message, OriginalCommand: '' }));
    const known = url.searchParams.get('Username') === 'ada' && url.searchParams.get('ApiKey') === 'key';
    server.addEventListener('close', () => provider.brokers.delete(socket));
    server.addEventListener('message', ({ data }) => {
      // Sent before the other side knew that this one closed, so it never arrived.
      if (!provider.brokers.has(socket)) return;
      const message = JSON.parse(data);
      if (!known) return answer(true, 'Not authorized for ' + url.search);
      if (message.Operation === 'PING') return answer(false, 'PONG');
      const [{ Target, Body }] = message.PublishCommands;
      const failed = provider.broker !== 'up' && { refused: provider.broker };
      const mode = letters[Body.m];
      provider.calls.push({ at: Date.now(), via: 'broker', mode, ...(mode !== 'stop' && { intensity: Body.i, ms: Body.d }), target: Target + '/' + Body.id, ...failed });
      if (provider.broker !== 'silent') answer(provider.broker === 'error', provider.broker === 'error' ? 'Refused for ' + url.search : 'Publish successful.');
    });
    return new WorkerResponse(null, { status: 101, webSocket: client });
  }
  async function outbound(request) {
    const url = new URL(request.url);
    if (url.host === 'broker.pishock.com') return openBroker(url);
    if (url.host === 'fcm.googleapis.com') {
      provider.pushes.push({ path: url.pathname, authorization: request.headers.get('Authorization'), body: Buffer.from(await request.arrayBuffer()), encoding: request.headers.get('Content-Encoding') });
      return new Response(null, { status: provider.pushStatus, headers: provider.pushTo ? { Location: provider.pushTo } : {} });
    }
    if (request.url === issuer + '/.well-known/jwks.json') {
      provider.jwksReads++;
      if (provider.jwksDown) return new Response(null, { status: 503 });
      return Response.json({ keys: [jwk] });
    }
    if (url.hostname.endsWith('.example')) {
      provider.reads.push(request.url);
      return provider.documents[request.url]?.(request) ?? new WorkerResponse(null, { status: 404 });
    }
    let call;
    if (url.host === 'api.openshock.app') provider.requests.push(Date.now());
    if (url.host === 'api.pishock.com' && request.method === 'POST') {
      const body = await request.json();
      const stop = body.Operation === 1 && body.Intensity === 0;
      call = stop ? { mode: 'stop' } : { mode: ['shock', 'vibrate', 'sound'][body.Operation], intensity: body.Intensity, ms: body.Duration };
    } else if (url.host === 'api.openshock.app' && url.pathname === '/2/shockers/control') {
      const [shock] = (await request.json()).shocks;
      const mode = openShockType[shock.type];
      call = mode === 'stop' ? { mode } : { mode, intensity: shock.intensity, ms: shock.duration };
    } else if (url.host === 'api.pishock.com' && url.pathname === '/Shockers') {
      const status = provider.refuse({ mode: 'list' });
      return status
        ? new Response(null, { status })
        : Response.json([{ HubId: 7, ShockerId: 1001, Name: 'Collar', IsV3: true }]);
    } else if (url.host === 'api.pishock.com' && url.pathname === '/Account') return Response.json({ UserId: 5, Username: 'ada' });
    else if (url.host === 'api.pishock.com' && url.pathname === '/Share/GetShared') {
      const status = provider.refuse({ mode: 'list' });
      return status ? new Response(null, { status }) : Response.json(provider.shares);
    }
    else if (url.pathname === '/1/shockers/' + uuid) {
      const status = provider.refuse({ mode: 'radio' });
      return status ? new Response(null, { status }) : Response.json({ data: { device: uuid, rfId: 12345, model: 'CaiXianlin' } });
    } else if (url.pathname.endsWith('/lcg')) {
      provider.looks++;
      if (provider.delay) await sleep(provider.delay);
      return new Response('{}', { status: provider.gateway });
    }
    else throw new Error('Unexpected outbound request ' + request.url);
    call.target = url.host === 'api.pishock.com' ? url.pathname.split('/').at(-1) : 'openshock';
    const status = provider.refuse(call, provider.calls);
    const late = provider.delayOf?.(call);
    if (late?.before) await sleep(late.before);
    provider.calls.push({ at: Date.now(), ...call, ...(status && { refused: status }) });
    if (provider.delay || late?.after) await sleep(provider.delay || late.after);
    return status ? new Response(null, { status }) : url.host === 'api.pishock.com' ? new Response(null, { status: 204 }) : Response.json({});
  }
  class TestLog extends Log {
    log(message) {
      log.push(message);
    }
  }
  const bundle = await build({
    entryPoints: [new URL('./faults.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'esm',
    external: ['cloudflare:workers'],
    target: 'es2022',
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      log: new TestLog(LogLevel.INFO),
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: '2026-12-01',
      d1Databases: ['DB'],
      durableObjects: { SESSIONS: { className: 'DeviceSession', useSQLite: true }, HUBS: { className: 'HubSession', useSQLite: true }, ACCOUNTS: { className: 'AccountBudget', useSQLite: true } },
      bindings: {
        CLERK_PUBLISHABLE_KEY: publishableKey,
        CREDENTIALS_KEY: randomBytes(32).toString('base64'),
        VERSION: 'dev',
        GUEST_TOKEN_SECRET: randomBytes(32).toString('hex'),
        ...extraBindings,
      },
      outboundService: outbound,
    }),
  );
  const db = await mf.getD1Database('DB');
  await migrate(db);

  const owner = token('owner');
  const call = (path, jwt = owner, method = 'GET', body) =>
    mf.dispatchFetch(base + path, {
      method,
      headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function json(path, jwt, method, body, status = 200) {
    const response = await call(path, jwt, method, body);
    const out = response.status === 204 ? null : await response.json();
    expect(response.status, JSON.stringify(out)).toBe(status);
    return out;
  }
  async function fixture(kind = 'openshock') {
    const space = await json('/spaces', owner, 'POST', { name: 'Local' }, 201);
    const device = await json('/spaces/' + space.id + '/devices', owner, 'POST', { name: 'Test', kind }, 201);
    return { space: '/spaces/' + space.id, device: '/devices/' + device.id, id: device.id, kind };
  }
  /** A device linked to a provider account. Those of OpenShock with the same `apiToken` share its limit of requests. */
  async function linked(kind = 'pishock', apiToken = 'token') {
    const f = await fixture(kind);
    const account = kind === 'pishock' ? { kind, username: 'ada', apiKey: 'key' } : { kind, apiToken };
    const connection = await json(f.space + '/connections', owner, 'POST', { label: 'House', account }, 201);
    const remoteId = kind === 'pishock' ? 'shocker:1001' : uuid;
    await json(f.device + '/link', owner, 'PUT', { connectionId: connection.id, remoteId });
    provider.reset();
    return { ...f, connection: f.space + '/connections/' + connection.id };
  }
  async function join(f, userId, grant) {
    await json(f.space + '/members', owner, 'POST', { userId }, 201);
    await json(f.device + '/grants/' + userId, owner, 'PUT', grant);
    return token(userId);
  }
  /** A link or a key of the owner for this device, or for the `devices` in `input`. */
  const invite = (f, input) => json(f.space + '/invitations', owner, 'POST', { devices: [f.id], ...input }, 201);
  /** What the owner reads of somebody on a device: `grant`, `own`, `told` and `takes`. Undefined when they have nothing there. */
  const lentTo = async (f, userId) => (await json(f.space + '/people')).find((who) => who.userId === userId)?.devices.find(({ deviceId }) => deviceId === f.id);
  /** A live socket that keeps every frame. `hold` sends heartbeats until `lift` or `freeze`. */
  async function live(f, jwt = owner) {
    const response = await mf.dispatchFetch(base + f.device + '/live', {
      headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + jwt },
    });
    expect(response.status).toBe(101);
    expect(response.headers.get('sec-websocket-protocol')).toBe('concurrent.v1');
    const ws = response.webSocket;
    const frames = [];
    let closed;
    let beat;
    ws.addEventListener('message', (e) => frames.push(JSON.parse(e.data)));
    ws.addEventListener('close', (e) => (closed = e.code));
    ws.accept();
    const send = (message) => ws.send(JSON.stringify(message));
    return {
      ws,
      frames,
      send,
      last: () => frames.filter((f) => f.type === 'state').at(-1),
      errors: () => frames.filter((f) => f.type === 'error').map((f) => f.error),
      closed: () => closed,
      hold(level, mode = 'vibrate', every = 200, choice = {}) {
        clearInterval(beat);
        send({ type: 'hold', level, mode, ...choice });
        beat = setInterval(() => send({ type: 'hold', level, mode, ...choice }), every);
      },
      freeze: () => clearInterval(beat),
      lift() {
        clearInterval(beat);
        send({ type: 'release' });
      },
      close(code) {
        clearInterval(beat);
        ws.close(code);
      },
    };
  }
  /** Test-only control of the device session, see faults.ts. */
  const faults = async (body) => (await mf.dispatchFetch(origin + '/__faults', { method: 'POST', body: JSON.stringify(body) })).json();
  return { faults, mf, db, log, provider, owner, call, json, fixture, linked, join, invite, lentTo, live, dispose: () => mf.dispose() };
}

/** Resolves once `check` returns something truthy. */
export async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await sleep(10);
  }
  throw new Error('Timed out waiting for ' + check);
}

/** The limits count by the minute, and one that is about to end would begin the count again. */
export async function minuteWithRoom() {
  const gone = Date.now() % 60_000;
  if (gone > 45_000) await sleep(60_000 - gone);
}

/** Calls a webhook as its sender does. */
export function fire({ mf }, { id, secret }, payload, { timestamp = Math.floor(Date.now() / 1000), nonce = randomUUID(), address = '192.0.2.1' } = {}) {
  const body = JSON.stringify(payload);
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${nonce}.${body}`).digest('hex');
  return mf.dispatchFetch(origin + '/hooks/' + id, { method: 'POST', body, headers: { 'CF-Connecting-IP': address, 'X-Concurrent-Signature': `t=${timestamp},n=${nonce},v1=${v1}` } });
}
