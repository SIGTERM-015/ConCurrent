import { expect } from 'vitest';
import { base } from './worker.mjs';

/** A phone that has the hub on its cable. `answer` says how each order goes, and with null the phone says nothing. */
export async function phone(w, f, secret, answer = () => true) {
  const response = await w.mf.dispatchFetch(base + f.device + '/cable', { headers: { Upgrade: 'websocket', Authorization: 'Bearer ' + secret } });
  expect(response.status).toBe(101);
  const ws = response.webSocket;
  const orders = [];
  const clocks = [];
  let read = 0;
  let closed;
  ws.addEventListener('message', async (e) => {
    const order = JSON.parse(e.data);
    if (order.type === 'clock') return clocks.push({ at: order.at, before: orders.length });
    if (order.type === 'access') return read++;
    orders.push({ ...order, came: Date.now() });
    const ok = await answer(order);
    if (ok !== null && !closed) ws.send(JSON.stringify({ n: order.n, ok }));
  });
  ws.addEventListener('close', (e) => (closed = { code: e.code, at: Date.now() }));
  ws.accept();
  // The local runtime sends the close frame at once, but ends the connection, which is all this client sees, only when the
  // other side has spoken before.
  ws.send('{"n":0,"ok":true}');
  return {
    ws,
    orders,
    clocks,
    /** How often it was told to read the device again. */
    read: () => read,
    pulses: () => orders.filter((o) => o.type === 'pulse'),
    stops: () => orders.filter((o) => o.type === 'stop'),
    closed: () => closed?.code,
    closedAt: () => closed?.at,
  };
}
/** Turns cable mode on, and answers with the key of the phone. */
export const cableKey = (w, f, shocker = 1001) => w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker } }, 201);
/** A device linked to PiShock, with its hub on the cable of a phone. */
export async function plugged(w, answer) {
  const f = await w.linked();
  const key = await cableKey(w, f);
  return { f, key, cable: await phone(w, f, key.secret, answer) };
}
