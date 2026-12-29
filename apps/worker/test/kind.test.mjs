import { expect, it } from 'vitest';
import { cableKey, onlyUsb, phone, plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';
import { uuid } from './worker.mjs';

// A hub that was flashed with the other firmware is still the same device.
const b = setup();
const flash = (f, kind, status = 200, jwt = b.w.owner) => b.w.json(f.device, jwt, 'PATCH', { kind }, status);
const send = (f, durationMs, status = 200) => b.w.json(f.device + '/commands', b.w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs }, status);
const born = async (f) => (await b.w.faults({ instance: f.id })).instance;

it('ends what is running, takes the cable keys away, and leaves everything else as it was', async () => {
  const { w } = b;
  const { f, key, cable } = await onlyUsb(w);
  const vera = await w.join(f, 'vera', grant);
  const widget = await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Widget', shot: { mode: 'vibrate', intensity: 5, durationMs: 300 } }, 201);
  await w.json(f.device, w.owner, 'PATCH', { name: 'Collar', warn: 60 });
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  expect(await flash(f, 'openshock')).toMatchObject({ id: f.id, kind: 'openshock', name: 'Collar', warn: 60, worn: true, ways: [], linked: false });
  expect(cable.orders.at(-1).type).toBe('stop');
  await until(() => cable.closed());
  expect(cable.closed()).toBe(4403);
  expect(cable.orders.at(-1).came).toBeLessThanOrEqual(cable.closedAt());
  s.lift();
  s.close();
  expect((await w.call(f.device + '/state', key.secret)).status).toBe(401);
  expect((await w.json(f.device + '/keys')).map(({ id }) => id)).toEqual([widget.id]);
  expect(await w.json(f.device, vera)).toMatchObject({ kind: 'openshock', grant: { ...grant, warn: 60 } });
  expect((await w.json(f.device + '/history')).uses).toMatchObject([{ mode: 'vibrate', intensity: 20 }]);
  expect(await w.json(f.device + '/stop', widget.secret, 'POST')).toMatchObject({ stopUnconfirmed: false });
});

it('a session that was awake uses the pace of the new firmware, in both directions', async () => {
  const { w } = b;
  const { f, cable } = await onlyUsb(w);
  const s = await w.live(f);
  const awake = await born(f);
  await send(f, 200);
  expect(cable.pulses()).toMatchObject([{ ms: 200 }]);
  await expect.poll(async () => (await w.json(f.device + '/state')).mode).toBe(null);
  await flash(f, 'openshock');
  // The simulator, meanwhile.
  expect(await send(f, 200, 400)).toEqual({ error: 'duration_too_short', detail: '300 ms' });
  const open = await phone(w, f, (await cableKey(w, f, 12345)).secret);
  expect(await send(f, 200, 400)).toEqual({ error: 'duration_too_short', detail: '300 ms' });
  // It keeps its shockers awake by itself.
  await w.json(f.device, w.owner, 'PATCH', { worn: true });
  await sleep(1000);
  expect(open.orders).toEqual([]);
  expect(await send(f, 300)).toMatchObject({ way: 'usb' });
  expect(open.pulses()).toMatchObject([{ ms: 300 }]);
  await expect.poll(async () => (await w.json(f.device + '/state')).mode).toBe(null);
  await flash(f, 'pishock');
  const back = await phone(w, f, (await cableKey(w, f)).secret);
  expect(await send(f, 200)).toMatchObject({ way: 'usb' });
  expect(back.pulses()).toMatchObject([{ ms: 200 }]);
  expect(await born(f)).toBe(awake);
  expect(cable.pulses()).toHaveLength(1);
  s.close();
});

it('is refused while an account is linked, and then nothing changes', async () => {
  const { w } = b;
  const { f, cable } = await plugged(w);
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length);
  expect(await flash(f, 'openshock', 409)).toEqual({ error: 'account_linked' });
  expect(await w.json(f.device, w.owner, 'PATCH', { kind: 'openshock', name: 'Other', worn: false }, 409)).toEqual({ error: 'account_linked' });
  await until(() => cable.pulses().length >= 3);
  expect([cable.stops(), s.errors()]).toEqual([[], []]);
  expect(await w.json(f.device)).toMatchObject({ kind: 'pishock', name: 'Test', worn: true, ways: [{ way: 'usb', online: true }, { way: 'wifi' }] });
  s.lift();
  s.close();
  // Without the account it goes, and one of the new kind can be linked.
  await w.json(f.device + '/link', w.owner, 'DELETE');
  await flash(f, 'openshock');
  const { id: connectionId } = await w.json(f.space + '/connections', w.owner, 'POST', { label: 'New', account: { kind: 'openshock', apiToken: 'token' } }, 201);
  w.provider.reset();
  expect(await w.json(f.device + '/link', w.owner, 'PUT', { connectionId, remoteId: uuid })).toMatchObject({ kind: 'openshock', ways: [{ way: 'wifi', online: true }] });
  expect(await send(f, 300)).toMatchObject({ way: 'wifi' });
  expect(b.outputs()).toMatchObject([{ target: 'openshock', ms: 300 }]);
});

it('the kind that it already has takes nothing away', async () => {
  const { w } = b;
  const { f, cable } = await plugged(w);
  await send(f, 30_000);
  expect(await flash(f, 'pishock')).toMatchObject({ ways: [{ way: 'usb', online: true }, { way: 'wifi' }] });
  expect([cable.stops(), cable.closed()]).toEqual([[], undefined]);
  await w.json(f.device + '/stop', w.owner, 'POST');
});

it('is only for the owner, and not for the keys of a phone', async () => {
  const { w } = b;
  const { f, key } = await onlyUsb(w);
  await flash(f, 'openshock', 404, await w.join(f, 'vera', grant));
  expect(await flash(f, 'openshock', 403, key.secret)).toEqual({ error: 'forbidden' });
  await flash(f, 'other', 400);
  expect(await w.json(f.device)).toMatchObject({ kind: 'pishock', ways: [{ way: 'usb' }] });
});

it('waits for a stop that nobody confirms, unless the owner insists', async () => {
  const { w } = b;
  const { f } = await onlyUsb(w, (o) => o.type !== 'stop');
  await send(f, 30_000);
  expect(await flash(f, 'openshock', 409)).toEqual({ error: 'stop_unconfirmed' });
  expect(await w.json(f.device)).toMatchObject({ kind: 'pishock', ways: [{ way: 'usb' }] });
  expect(await w.json(f.device + '?force=true', w.owner, 'PATCH', { kind: 'openshock' })).toMatchObject({ kind: 'openshock', ways: [] });
});
