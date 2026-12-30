import { expect } from 'vitest';
import { base } from './worker.mjs';

/** What a phone answers when its hub goes away with an order: no, and its socket closes with it. */
export const GONE = 'gone';
/** What it answers when the network held a pulse back for too long, and nothing went to the hub. */
export const LATE = 'late';
/** A phone or a computer that has the hub on its cable. `answer` says how each order goes, and with null the phone says nothing. */
export async function phone(w, f, secret, answer = () => true, token = { Authorization: 'Bearer ' + secret }) {
  const response = await w.mf.dispatchFetch(base + f.device + '/cable', { headers: { Upgrade: 'websocket', ...token } });
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  const orders = [];
  const clocks = [];
  const radios = [];
  let read = 0;
  let closed;
  ws.addEventListener('message', async (e) => {
    const order = JSON.parse(e.data);
    if (order.type === 'clock') return clocks.push({ at: order.at, before: orders.length });
    if (order.type === 'access') return read++;
    if (order.type === 'radio') return radios.push(order);
    orders.push({ ...order, came: Date.now() });
    const ok = await answer(order);
    // An order may still come right after this side closed.
    if (ok === null || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ n: order.n, ok: ok === true, ...(ok === LATE && { why: LATE }) }));
    if (ok === GONE) ws.close(1000);
  });
  ws.addEventListener('close', (e) => (closed = { code: e.code, at: Date.now() }));
  ws.accept();
  // The local runtime sends the close frame at once, but ends the connection, which is all this client sees, only when the
  // other side has spoken before.
  ws.send('{"n":0,"ok":true}');
  return {
    ws,
    protocol: response.headers.get('sec-websocket-protocol'),
    orders,
    clocks,
    /** How it was told to call its shocker. */
    radios,
    /** How often it was told to read the device again. */
    read: () => read,
    pulses: () => orders.filter((o) => o.type === 'pulse'),
    stops: () => orders.filter((o) => o.type === 'stop'),
    closed: () => closed?.code,
    closedAt: () => closed?.at,
  };
}
/** The number of the shocker that `linked()` links, by the firmware of its hub. */
const NUMBER = { pishock: 1001, openshock: 12345 };
/** Sets a phone or a computer up, and answers with its key. */
export const cableKey = (w, f, shocker = NUMBER[f.kind]) => w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker } }, 201);
/** A device with its hub on the cable of a phone, and with its account too, so that it has both ways. */
export async function plugged(w, answer, kind) {
  const f = await w.linked(kind);
  const key = await cableKey(w, f);
  return { f, key, cable: await phone(w, f, key.secret, answer) };
}
/** The same without an account: USB is the only way. */
export async function onlyUsb(w, answer, kind = 'pishock') {
  const f = await w.fixture(kind);
  const key = await cableKey(w, f);
  return { f, key, cable: await phone(w, f, key.secret, answer) };
}
