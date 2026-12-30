import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { origin } from './worker.mjs';

// A hub with OpenShock that has this server as its own. It asks what its firmware asks, reads each message like it and answers
// every ping at once, in order.
export const PONG = Buffer.from('0c00000008000c000700080008000000000000010c000000080010000800040008000000c3ffffff40e2010000000000', 'hex');
const MODELS = ['caixianlin', 'petrainer', 'petrainer998dr', 'wellturnt330'];
const MODES = ['stop', 'shock', 'vibrate', 'sound'];

/** Any FlatBuffer: where the field `n` of the table at `table` is, or 0 without it. */
const place = (b, table, n) => {
  const list = table - b.readInt32LE(table);
  const at = 4 + n * 2 < b.readUInt16LE(list) ? b.readUInt16LE(list + 4 + n * 2) : 0;
  return at && table + at;
};
const follow = (b, at) => at + b.readUInt32LE(at);
function read(b) {
  const root = follow(b, 0);
  const kind = b.readUInt8(place(b, root, 0));
  const payload = follow(b, place(b, root, 1));
  if (kind === 1) return { type: 'ping', at: Number(b.readBigUInt64LE(place(b, payload, 0))) };
  expect(kind).toBe(3);
  const list = follow(b, place(b, payload, 0));
  expect(b.readUInt32LE(list)).toBe(1);
  const order = follow(b, list + 4);
  const byte = (n) => (place(b, order, n) ? b.readUInt8(place(b, order, n)) : 0);
  const two = (n) => (place(b, order, n) ? b.readUInt16LE(place(b, order, n)) : 0);
  return { type: 'order', model: MODELS[byte(0)], shocker: two(1), mode: MODES[byte(2)], intensity: byte(3), ms: two(4) };
}

export const VERSION = '1.6.0';
export const ask = (w, path, headers = {}) => w.mf.dispatchFetch(origin + path, { headers });

/** The hub starts: it asks who it is and where to connect, and connects. `answers` says whether it reads what it gets. */
export async function start(w, secret, answers = () => true) {
  const answer = await ask(w, '/1/device/self', { DeviceToken: secret });
  expect(answer.status).toBe(200);
  const self = await answer.json();
  const { host, port, path } = await (await ask(w, '/2/device/assignLCG?version=2', { DeviceToken: secret })).json();
  expect({ host, port }).toEqual({ host: new URL(origin).host, port: 443 });
  const response = await ask(w, path, { Upgrade: 'websocket', 'Device-Token': secret, 'Firmware-Version': VERSION });
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  const orders = [];
  /** What it got, one after the other. */
  const heard = [];
  let pings = 0;
  let closed;
  ws.addEventListener('message', ({ data }) => {
    const said = read(Buffer.from(data));
    heard.push(said.mode ?? said.type);
    if (said.type === 'order') orders.push({ ...said, came: Date.now() });
    else pings++;
    // A ping may still come right after this side closed.
    if (said.type === 'ping' && answers(orders.at(-1)) && ws.readyState === WebSocket.OPEN) ws.send(PONG);
  });
  ws.addEventListener('close', ({ code }) => (closed = code));
  ws.accept();
  // As in cable.mjs: the local runtime only says that it closed when this side has spoken before.
  ws.send('hello');
  return {
    self,
    ws,
    orders,
    heard,
    pings: () => pings,
    pulses: () => orders.filter(({ mode }) => mode !== 'stop'),
    stops: () => orders.filter(({ mode }) => mode === 'stop'),
    closed: () => closed,
  };
}

export const make = (w, f, id = randomUUID(), name = 'Hub') => w.json(`${f.space}/hubs/${id}`, w.owner, 'PUT', { name });
export const RADIO = { shocker: 2244, model: 'caixianlin' };
export const linkTo = (w, f, hub, { model, shocker } = RADIO, status = 200) => w.json(f.device + '/link', w.owner, 'PUT', { connectionId: hub.id, remoteId: `radio:${model}:${shocker}` }, status);
/** A device whose Wi-Fi is a hub of this server, which is there. */
export async function onHub(w, answers) {
  const f = await w.fixture('openshock');
  const made = await make(w, f);
  await linkTo(w, f, made);
  return { f, made, hub: await start(w, made.secret, answers) };
}
