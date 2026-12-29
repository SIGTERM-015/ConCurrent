// What this server and a hub with OpenShock say to each other: FlatBuffers, as in OpenShock/flatbuffers-schemas. Only two
// messages go and one matters of those that come, so they are written here byte by byte. A test has each as the hub reads it.
import type { DriverMode, HUB_MODELS, Radio } from '@concurrent/core';

/** Its place in the list is what goes. */
const MODELS: readonly (typeof HUB_MODELS)[number][] = ['caixianlin', 'petrainer', 'petrainer998dr', 'wellturnt330'];
const TYPES: readonly (DriverMode | 'stop')[] = ['stop', 'shock', 'vibrate', 'sound'];
/** The kinds of message to a hub, and the one from it. */
const PING = 1, ORDERS = 3, PONG = 1;

/** `GatewayToHubMessage`, which has another table behind it, and how long both are. The table begins with the list of its fields. */
function message(kind: number, payload: number, bytes: number) {
  const view = new DataView(new ArrayBuffer(bytes));
  view.setUint32(0, 12, true);
  fields(view, 4, 12, 12, [4, 8]);
  view.setUint8(16, kind);
  view.setUint32(20, payload - 20, true);
  return view;
}
/** The list of the fields of the table at `table`, which is `size` long: where in it each one is. */
function fields(view: DataView, at: number, table: number, size: number, places: number[]) {
  [4 + places.length * 2, size, ...places].forEach((value, i) => view.setUint16(at + i * 2, value, true));
  view.setInt32(table, table - at, true);
}

/** The hub answers it at once. One that got none for 90 seconds looks for its server again. */
export function pingBytes(now: number) {
  const view = message(PING, 36, 48);
  fields(view, 24, 36, 12, [4]);
  view.setBigUint64(40, BigInt(now), true);
  return view.buffer;
}

export type HubOrder = { mode: DriverMode | 'stop'; intensity: number; ms: number };
/** A list with one order. It takes the place of the one before for the same shocker. */
export function orderBytes({ shocker, model }: Radio, { mode, intensity, ms }: HubOrder) {
  const view = message(ORDERS, 32, 76);
  fields(view, 24, 32, 8, [4]);
  view.setUint32(36, 4, true);
  view.setUint32(40, 1, true);
  view.setUint32(44, 20, true);
  fields(view, 48, 64, 12, [8, 4, 9, 10, 6]);
  view.setUint16(68, shocker, true);
  view.setUint16(70, ms, true);
  view.setUint8(72, MODELS.indexOf(model as (typeof MODELS)[number]));
  view.setUint8(73, TYPES.indexOf(mode));
  view.setUint8(74, intensity);
  return view.buffer;
}

/** Whether it is the answer to a ping. The rest that a hub says is about its updates. */
export function isPong(data: ArrayBuffer) {
  const view = new DataView(data);
  try {
    const table = view.getUint32(0, true);
    const list = table - view.getInt32(table, true);
    const place = view.getUint16(list, true) > 4 ? view.getUint16(list + 4, true) : 0;
    return place > 0 && view.getUint8(table + place) === PONG;
  } catch {
    // It ends before what it says that it has.
    return false;
  }
}
