import { expect, it } from 'vitest';
import { cableKey, phone } from './cable.mjs';
import { grant, setup, token, until } from './faults.mjs';

// Several devices put on or taken off at once.
const b = setup();
const PUSH = 'https://fcm.googleapis.com/fcm/send/';
const wear = (f, change, status = 200, jwt = b.w.owner) => b.w.json(f.space + '/worn', jwt, 'PATCH', change, status);
/** Another device in the space of `f`, with its hub on a cable. */
async function withCable(f, answer) {
  const g = await b.another(f, 'Other');
  return { g, cable: await phone(b.w, g, (await cableKey(b.w, g)).secret, answer) };
}
const worn = async (...all) => Promise.all(all.map(async (f) => (await b.w.json(f.device)).worn));

it('puts some on and takes others off, and answers with them', async () => {
  const f = await b.w.fixture();
  const { g } = await withCable(f);
  const { g: h } = await withCable(f);
  await b.w.json(f.device, b.w.owner, 'PATCH', { worn: false });
  const views = await wear(f, { on: [f.id], off: [g.id] });
  expect(views).toMatchObject([{ id: f.id, worn: true, owner: true, ways: [] }, { id: g.id, worn: false, ways: [{ way: 'usb', online: true }] }]);
  expect(await worn(f, g, h)).toEqual([true, false, true]);
  // The same again changes nothing.
  await wear(f, { on: [f.id, f.id], off: [g.id] });
  expect(await worn(f, g, h)).toEqual([true, false, true]);
});

it('is all or nothing, only for devices of that space, and only for its owner', async () => {
  const { w } = b;
  const f = await w.fixture();
  const { g } = await withCable(f);
  const other = await w.fixture();
  const vera = await w.join(f, 'vera', { ...grant, shock: true });
  const guest = await w.invite(f, { kind: 'guest', grant });
  const notice = await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', notice: { push: PUSH + 'a' } }, 201);
  for (const off of [[f.id, other.id], [f.id, 'nothing'], [g.id, f.id, other.id]]) expect(await wear(f, { off }, 404)).toEqual({ error: 'device_not_found' });
  for (const who of [vera, 'cg_' + guest.code, token('stranger')]) await wear(f, { off: [f.id] }, 404, who);
  await wear(f, { off: [f.id] }, 403, notice.secret);
  for (const bad of [{}, { on: [], off: [] }, { on: [f.id], off: [f.id] }, { on: 'x' }, { worn: true }]) await wear(f, bad, 400);
  expect(await worn(f, g, other)).toEqual([true, true, true]);
});

it('ends what is running on each, without one waiting for another, and lets nobody send', async () => {
  const { w } = b;
  const f = await w.linked();
  // This phone takes a second to say that it stopped.
  const slow = await withCable(f, (o) => (o.type === 'stop' ? new Promise((resolve) => setTimeout(resolve, 1000, true)) : true));
  const { g, cable } = await withCable(f);
  const [first, second, third] = [await w.live(slow.g), await w.live(g), await w.live(f)];
  for (const s of [first, second, third]) s.hold(20);
  await until(() => [first, second, third].every((s) => s.last()?.acknowledgedLevel === 20));
  const asked = Date.now();
  await wear(f, { off: [slow.g.id, g.id, f.id] });
  await until(() => slow.cable.stops().length && cable.stops().length && b.stops().length);
  for (const at of [slow.cable.stops()[0].came, cable.stops()[0].came, b.stops()[0].at]) expect(at - asked).toBeLessThan(500);
  for (const s of [first, second, third]) {
    await until(() => s.errors().includes('not_worn'));
    s.lift();
  }
  for (const x of [f, g, slow.g]) expect(await w.json(x.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 5, durationMs: 300 }, 409)).toEqual({ error: 'not_worn' });
  for (const s of [first, second, third]) s.close();
});

it('does to each one what putting it on or taking it off alone does', async () => {
  const { w } = b;
  const f = await w.fixture('pishock');
  const { g, cable } = await withCable(f);
  const pausedUntil = new Date(Date.now() + 600_000).toISOString();
  await w.json(f.device, w.owner, 'PATCH', { pausedUntil });
  await w.json(g.device, w.owner, 'PATCH', { paused: true, worn: false });
  await until(() => cable.read() >= 2);
  // A phone that shows both, and one that shows the first.
  for (const [device, name] of [[f, 'both'], [g, 'both'], [f, 'one']]) await w.json(device.device + '/keys', w.owner, 'POST', { name, notice: { push: PUSH + name } }, 201);
  w.provider.reset();
  // Taking it off ends a pause that had an end. A pause without one stays.
  expect(await wear(f, { off: [f.id], on: [g.id] })).toMatchObject([{ id: g.id, worn: true, paused: true }, { id: f.id, worn: false, paused: false, pausedUntil: null }]);
  // The shocker that was put on is kept awake.
  await until(() => cable.pulses().length);
  expect(cable.pulses()).toMatchObject([{ intensity: 0, ms: 300 }]);
  await until(() => w.provider.pushes.length >= 2);
  expect(w.provider.pushes.map(({ path }) => path.split('/').at(-1)).sort()).toEqual(['both', 'one']);
});
