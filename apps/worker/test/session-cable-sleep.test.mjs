import { expect, it } from 'vitest';
import { phone, plugged } from './cable.mjs';
import { setup, sleep, until } from './faults.mjs';

const b = setup();
const born = async (f) => (await b.w.faults({ instance: f.id })).instance;

it('finds the phone again after the session slept, and keeps the shocker awake without repeating itself', { timeout: 60_000 }, async () => {
  const { w } = b;
  const { f, cable } = await plugged(w);
  const s = await w.live(f);
  // A page that opens gets both ways ready. That is over before PiShock can be reached, so what connects to it later is
  // the session by itself, and it should not: with USB there it can sleep.
  await sleep(500);
  w.provider.broker = 'up';
  await w.json(f.device, w.owner, 'PATCH', { worn: true });
  await until(() => cable.orders.length);
  expect(cable.orders).toMatchObject([{ type: 'pulse', n: 1, mode: 'vibrate', intensity: 0, ms: 300 }]);
  const before = await born(f);
  // It sleeps after some 10 s, and the alarm at 20 s wakes it. The shocker heard something less than a minute ago.
  await sleep(24_000);
  expect(cable.orders).toHaveLength(1);
  expect(await born(f)).not.toBe(before);
  expect(await w.json(f.device)).toMatchObject({ ways: [{ way: 'usb', online: true }, { way: 'wifi', online: null }], online: true });
  s.hold(20);
  await until(() => s.last()?.acknowledgedLevel === 20);
  expect(cable.orders.slice(1)).toMatchObject([{ type: 'pulse', n: 2, mode: 'vibrate', intensity: 20, ms: 1000 }]);
  s.lift();
  await until(() => cable.stops().length);
  await until(() => s.last().acknowledgedLevel === 0);
  expect(s.last()).toMatchObject({ stopUnconfirmed: false });
  expect(s.errors()).toEqual([]);
  expect(cable.closed()).toBeUndefined();
  expect(w.provider.calls).toEqual([]);
  expect(w.provider.brokers.size).toBe(0);
  s.close();
});

it('does not nudge the shocker again because the phone opened another socket', { timeout: 30_000 }, async () => {
  const { w } = b;
  const { f, key, cable } = await plugged(w);
  const wear = () => w.json(f.device, w.owner, 'PATCH', { worn: true });
  await wear();
  await until(() => cable.orders.length);
  cable.ws.close(1000);
  await until(async () => !(await w.json(f.device)).online);
  const next = await phone(w, f, key.secret);
  // The alarm runs at once after this.
  await wear();
  await sleep(1_500);
  expect(next.orders).toEqual([]);
  expect(cable.orders).toHaveLength(1);
});
