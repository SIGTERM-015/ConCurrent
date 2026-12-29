import { expect, it } from 'vitest';
import { onlyUsb, phone, plugged } from './cable.mjs';
import { grant, setup, until } from './faults.mjs';

// The shocker on the cable of a hub with OpenShock is called by a number and a kind, which nobody has to know: pairing changes
// them, and whoever has the hub hears it from here.
const b = setup();
const OPEN = 'openshock';
const HOLTEK = { shocker: 40123, model: 'petrainer998dr' };
const cable = (f, more, status = 201) => b.w.json(f.device + '/keys', b.w.owner, 'POST', { name: 'Pixel', cable: more }, status);
const pair = (f, radio, { status = 200, who = b.w.owner, force = false } = {}) => b.w.json(f.device + '/radio' + (force ? '?force=true' : ''), who, 'PUT', radio, status);
const called = (f) => b.w.json(f.device + '/radio').then(({ radio }) => radio);

it('the hub is told how to call its shocker when it connects and when that changes, and the orders go on over the same socket', async () => {
  const { w } = b;
  const f = await w.fixture(OPEN);
  const { secret } = await cable(f, { shocker: 12345, model: 'caixianlin' });
  expect(await called(f)).toEqual({ shocker: 12345, model: 'caixianlin' });
  const pixel = await phone(w, f, secret);
  await until(() => pixel.radios.length > 0);
  expect(pixel.radios[0]).toEqual({ type: 'radio', shocker: 12345, model: 'caixianlin' });
  expect(pixel.clocks).toMatchObject([{ before: 0 }]);

  expect(await pair(f, HOLTEK)).toEqual({ radio: HOLTEK });
  await until(() => pixel.radios.at(-1).shocker === 40123);
  expect(pixel.radios.at(-1)).toEqual({ type: 'radio', ...HOLTEK });
  expect(await called(f)).toEqual(HOLTEK);
  expect(await w.json(f.device)).toMatchObject({ shocker: 40123, ways: [{ way: 'usb', online: true }] });
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).toMatchObject({ way: 'usb' });
  expect(pixel.closed()).toBe(undefined);
});

it('what is on stops before the shocker gets another name, and when that is not sure it needs a yes', async () => {
  const { w } = b;
  let takes = true;
  const { f, cable: pixel } = await onlyUsb(w, ({ type }) => type === 'pulse' || takes, OPEN);
  const s = await w.live(f);
  s.hold(20);
  await until(() => pixel.pulses().length >= 1);
  await pair(f, HOLTEK);
  expect(pixel.stops().length).toBeGreaterThanOrEqual(1);
  const stopped = pixel.orders.findIndex(({ type }) => type === 'stop');
  expect(pixel.orders.slice(stopped).filter(({ type }) => type === 'pulse')).toEqual([]);
  s.lift();
  s.close();

  takes = false;
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 5000 });
  expect(await pair(f, { shocker: 7, model: 'd80' }, { status: 409 })).toEqual({ error: 'stop_unconfirmed' });
  expect(await called(f)).toEqual(HOLTEK);
  await pair(f, { shocker: 7, model: 'd80' }, { force: true });
  expect(await called(f)).toEqual({ shocker: 7, model: 'd80' });
});

it('all the phones and computers of a device call it the same', async () => {
  const { w } = b;
  const f = await w.fixture(OPEN);
  const first = await phone(w, f, (await cable(f, { shocker: 1, model: 'caixianlin' })).secret);
  const second = await phone(w, f, (await cable(f, { shocker: 1, model: 'd80' })).secret);
  await until(() => first.radios.at(-1)?.model === 'd80');
  await pair(f, HOLTEK);
  await until(() => [first, second].every(({ radios }) => radios.at(-1).shocker === 40123));
  expect(await called(f)).toEqual(HOLTEK);
});

it('only its owner pairs, only on USB, and never against what an account says', async () => {
  const { w } = b;
  const f = await w.fixture(OPEN);
  expect(await pair(f, HOLTEK, { status: 409 })).toEqual({ error: 'no_cable' });
  const { secret } = await cable(f, { shocker: 1, model: 'caixianlin' });
  expect(await pair(f, HOLTEK, { status: 404, who: await w.join(f, 'vera', grant) })).toEqual({ error: 'device_not_found' });
  await pair(f, HOLTEK, { status: 403, who: secret });
  for (const wrong of [{ shocker: 65_536, model: 'd80' }, { shocker: 1 }, { shocker: 1, model: 'other' }]) await pair(f, wrong, { status: 400 });
  expect(await called(f)).toEqual({ shocker: 1, model: 'caixianlin' });

  const both = (await plugged(w, undefined, OPEN)).f;
  expect(await pair(both, HOLTEK, { status: 409 })).toEqual({ error: 'account_linked' });
  expect(await called(both)).toEqual({ shocker: 12345, model: 'caixianlin' });
  expect(await pair((await onlyUsb(w)).f, HOLTEK, { status: 409 })).toEqual({ error: 'no_cable' });
});

it('a key from before, which said only its number, stays as it was and is told nothing', async () => {
  const { w } = b;
  const { f, cable: pixel } = await onlyUsb(w, undefined, OPEN);
  expect(await called(f)).toBe(null);
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).toMatchObject({ way: 'usb' });
  expect(pixel.radios).toEqual([]);
});

it('whoever has the hub can ask for the clock again, and goes on with the same socket', async () => {
  const { w } = b;
  const { f, cable: pixel } = await onlyUsb(w, undefined, OPEN);
  await until(() => pixel.clocks.length === 1);
  pixel.ws.send('{"type":"clock"}');
  await until(() => pixel.clocks.length === 2);
  expect(Math.abs(pixel.clocks[1].at - Date.now())).toBeLessThan(2000);
  expect(await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 })).toMatchObject({ way: 'usb' });
  expect(pixel.closed()).toBe(undefined);
});
