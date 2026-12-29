import { expect, it } from 'vitest';
import { cableKey, onlyUsb, phone, plugged } from './cable.mjs';
import { setup, until } from './faults.mjs';

// What happens to a hold when one of the two ways to its hub fails, goes away or is turned off.
const b = setup();
/** A hold that goes over USB. `silent()` takes the phone out of reach without a word. */
async function holding(choice, answer = () => true) {
  let there = true;
  const { f, key, cable } = await plugged(b.w, (o) => (there ? answer(o) : null));
  const s = await b.w.live(f);
  s.hold(20, 'vibrate', 200, choice);
  await until(() => s.last()?.way === 'usb');
  return { f, key, cable, s, silent: () => (there = false) };
}

it('Wi-Fi takes over when the phone vanishes, within the time an answer may take, and keeps the output', async () => {
  const { f, key, cable, s, silent } = await holding();
  silent();
  const count = cable.pulses().length;
  await until(() => cable.pulses().length > count);
  const [first] = await until(() => b.outputs().length && b.outputs());
  expect(first).toMatchObject({ mode: 'vibrate', intensity: 20, ms: 1000 });
  // The last one that was answered went 800 ms before, and lasts a second.
  expect(first.at - cable.pulses()[count].came).toBeLessThan(1700);
  await until(() => s.last().way === 'wifi');
  expect(cable.closed()).toBe(1011);
  // It does not go back, also when the phone does.
  const back = await phone(b.w, f, key.secret);
  await until(() => b.outputs().length === 3);
  expect(back.pulses()).toEqual([]);
  expect(s.errors()).toEqual([]);
  s.lift();
  await until(() => s.last().mode === null);
  // The next one begins by the first way again.
  s.hold(30);
  await until(() => back.pulses().length);
  expect(back.pulses()[0]).toMatchObject({ intensity: 30 });
  s.lift();
  s.close();
});

it('Wi-Fi takes over at once when the phone says goodbye', async () => {
  const { cable, s } = await holding();
  cable.ws.close(1000);
  const gone = Date.now();
  const [first] = await until(() => b.outputs().length && b.outputs());
  expect(first.at - gone).toBeLessThan(400);
  await until(() => s.last().way === 'wifi');
  expect(s.errors()).toEqual([]);
  s.lift();
  s.close();
});

it('USB takes over when the account fails', async () => {
  const { f, cable } = await plugged(b.w);
  const s = await b.w.live(f);
  s.hold(20, 'vibrate', 200, { way: 'wifi' });
  await until(() => s.last()?.way === 'wifi');
  expect(cable.pulses()).toEqual([]);
  b.w.provider.refuse = (c) => (c.mode === 'stop' ? undefined : 401);
  await until(() => s.last().way === 'usb');
  await until(() => cable.pulses().length === 2);
  expect(b.outputs().filter((c) => c.refused)).toHaveLength(1);
  expect(s.errors()).toEqual([]);
  s.lift();
  s.close();
});

it('without failover the hold ends with its way', async () => {
  const { cable, s } = await holding({ failover: false });
  cable.ws.close(1000);
  await until(() => s.errors().includes('send_failed'));
  expect(b.outputs()).toEqual([]);
  s.lift();
  s.close();
});

it('the newest message chooses the way, from the next pulse on', async () => {
  const { cable, s } = await holding();
  s.hold(20, 'vibrate', 200, { way: 'wifi' });
  await until(() => s.last().way === 'wifi');
  const count = cable.pulses().length;
  await until(() => b.outputs().length === 2);
  expect(cable.pulses()).toHaveLength(count);
  s.hold(20, 'vibrate', 200, { way: 'usb' });
  await until(() => s.last().way === 'usb');
  s.lift();
  // It used both, so both are told to stop.
  await until(() => cable.stops().length && b.stops().length);
  expect(s.errors()).toEqual([]);
  s.close();
});

it.each([
  ['the phone', { after: 0 }, 900],
  ['the account', { after: 900 }, 0],
])('a stop goes to both ways at once, also when %s takes long to answer', async (_, wifi, usb) => {
  const { f, cable, s } = await holding({}, async (o) => (o.type === 'stop' && usb && (await new Promise((r) => setTimeout(r, usb))), true));
  s.hold(20, 'vibrate', 200, { way: 'wifi' });
  await until(() => s.last().way === 'wifi');
  b.w.provider.delayOf = (c) => (c.mode === 'stop' ? wifi : null);
  const asked = Date.now();
  expect(await b.w.json(f.device + '/stop', b.w.owner, 'POST')).toMatchObject({ mode: null, way: null, stopUnconfirmed: false });
  // The last pulse went over Wi-Fi, so that is the one whose word counts.
  if (usb) expect(Date.now() - asked).toBeLessThan(600);
  else expect(Date.now() - asked).toBeGreaterThanOrEqual(890);
  expect(cable.stops()[0].came - asked).toBeLessThan(200);
  expect(b.stops()[0].at - asked).toBeLessThan(200);
  s.close();
});

it.each([
  ['its key is given back', (f, key) => b.w.json(f.device + '/keys/self', key.secret, 'DELETE', undefined, 204), 4403],
  ['it goes away', (_, __, cable) => cable.ws.close(1000), 1000],
])('a hold goes on over the cable of another computer when %s, also without failover', async (_, end, code) => {
  const { f, cable: computer } = await onlyUsb(b.w);
  const key = await cableKey(b.w, f);
  const mobile = await phone(b.w, f, key.secret);
  const s = await b.w.live(f);
  s.hold(20, 'vibrate', 200, { failover: false });
  await until(() => mobile.pulses().length);
  await until(() => s.last()?.acknowledgedLevel === 20);
  expect(computer.pulses()).toEqual([]);
  const gone = Date.now();
  await end(f, key, mobile);
  await until(() => computer.pulses().length);
  expect(computer.pulses()[0].came - gone).toBeLessThan(400);
  await until(() => mobile.closed());
  expect(mobile.closed()).toBe(code);
  await until(() => computer.pulses().length === 3);
  expect(s.errors()).toEqual([]);
  expect(s.last()).toMatchObject({ way: 'usb', acknowledgedLevel: 20 });
  s.lift();
  await until(() => computer.stops().length);
  s.close();
});

it('unlinking during a hold over USB changes nothing, and turning off the last way ends it', async () => {
  const { f, key, cable, s } = await holding();
  await b.w.json(f.device + '/link', b.w.owner, 'DELETE');
  const count = cable.pulses().length;
  await until(() => cable.pulses().length >= count + 2);
  expect(cable.stops()).toEqual([]);
  expect(s.errors()).toEqual([]);
  await b.w.json(f.device + '/keys/' + key.id, b.w.owner, 'DELETE', undefined, 204);
  await until(() => s.errors().includes('cancelled'));
  await until(() => cable.closed());
  expect(cable.orders.at(-1).type).toBe('stop');
  expect(b.w.provider.calls).toEqual([]);
  s.close();
});

it('unlinking during a hold over Wi-Fi moves it to USB, or ends it when it may not move', async () => {
  for (const failover of [true, false]) {
    b.w.provider.calls.length = 0;
    const { f, cable } = await plugged(b.w);
    const s = await b.w.live(f);
    s.hold(20, 'vibrate', 200, { way: 'wifi', failover });
    await until(() => s.last()?.way === 'wifi');
    await b.w.json(f.device + '/link', b.w.owner, 'DELETE');
    const count = b.outputs().length;
    if (failover) await until(() => cable.pulses().length === 2);
    else await until(() => s.errors().includes('release_required'));
    expect(cable.pulses().length > 0).toBe(failover);
    expect(b.outputs()).toHaveLength(count);
    s.lift();
    s.close();
    await until(() => b.stops().length);
  }
});

it('never lasts longer than was asked for, whatever fails on the way', async () => {
  const { w } = b;
  const command = (f, durationMs, status) => w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs }, status);
  const quiet = { type: 'stop' };
  // Nobody knows whether the phone played it, so nothing is left to send.
  const short = await plugged(w, (o) => (o.type === quiet.type ? true : null));
  expect(await command(short.f, 1000, 502)).toEqual({ error: 'send_failed', detail: 'The cable phone did not answer' });
  expect(short.cable.pulses()).toHaveLength(1);
  expect(b.outputs()).toEqual([]);

  const long = await plugged(w, (o) => (o.type === quiet.type ? true : null));
  expect(await command(long.f, 3000)).toMatchObject({ way: 'wifi' });
  const [{ came }] = long.cable.pulses();
  await until(() => b.stops().length > 0 && b.outputs().length > 1);
  await expect.poll(async () => (await w.json(long.f.device + '/state')).mode).toBe(null);
  const ends = b.outputs().map((c) => c.at + c.ms - came);
  expect(Math.max(...ends)).toBeLessThan(3150);
  expect(Math.max(...ends)).toBeGreaterThan(2500);

  const both = await onlyUsb(w);
  await command(both.f, 1300);
  await until(() => both.cable.stops().length);
  const pulses = both.cable.pulses();
  expect(pulses.at(-1).at + pulses.at(-1).ms - pulses[0].at).toBeLessThan(1350);
});
