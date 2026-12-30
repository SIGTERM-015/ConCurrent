import { expect, it } from 'vitest';
import { cableKey, phone } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// The permission and the ways of the next pulse are read while the last one plays, and what changes meanwhile counts all the same.
const b = setup();
const gaps = (calls) => calls.slice(1).map((c, i) => c.at - calls[i].at);

it.each([
  ['openshock', 1200],
  ['pishock', 1000],
])('a slow database leaves no gap between the pulses of %s', async (kind, renewMs) => {
  const { w } = b;
  const f = await w.linked(kind);
  const s = await w.live(f, await w.join(f, 'vera', grant));
  s.hold(20);
  await until(() => b.outputs().length === 1);
  // A member takes two reads, one after the other.
  await w.faults({ set: { dbDelay: 150 } });
  await until(() => b.outputs().length === 5, 9000);
  // The first of them may have been planned before the database was slow.
  expect(Math.max(...gaps(b.outputs()).slice(1))).toBeLessThan(renewMs + 120);
  s.lift();
  await until(() => b.stops().length);
  expect(s.errors()).toEqual([]);
  s.close();
});

const LONG = { mode: 'vibrate', intensity: 20, durationMs: 15_000 };
/** The next pulse is due a second after this one, and what it is checked against is read half a second before. */
async function reading(f, jwt) {
  const { w } = b;
  await w.json(f.device + '/commands', jwt, 'POST', LONG);
  await until(() => b.outputs().length === 2);
  await w.faults({ set: { dbDelay: 250 } });
  await sleep(b.outputs()[1].at + 620 - Date.now());
}
it.each([
  ['is removed', (f) => b.w.call(f.space + '/members/gone', b.w.owner, 'DELETE')],
  ['is denied the mode', (f) => b.w.call(f.device + '/grants/gone', b.w.owner, 'PUT', { ...grant, vibrate: false })],
  ['is paused', (f) => b.w.call(f.device + '/grants/gone', b.w.owner, 'PATCH', { paused: true })],
  ['is on a device that was taken off', (f) => b.w.call(f.device, b.w.owner, 'PATCH', { worn: false })],
])('sends nothing more for somebody who %s after the next pulse was read', async (_, change) => {
  const { w } = b;
  const f = await w.linked();
  await reading(f, await w.join(f, 'gone', grant));
  const answer = change(f);
  expect((await answer).ok).toBe(true);
  await until(() => b.stops().length);
  await sleep(1200);
  expect(b.outputs()).toHaveLength(2);
});

it('sends the next pulse with the limit that was set after it was read', async () => {
  const { w } = b;
  const f = await w.linked();
  await reading(f, await w.join(f, 'gone', { ...grant, maxIntensity: 80 }));
  await w.json(f.device + '/grants/gone', w.owner, 'PUT', { ...grant, maxIntensity: 5 });
  await until(() => b.outputs().length >= 4);
  expect(b.outputs().slice(2).every((c) => c.intensity === 5)).toBe(true);
  await w.json(f.device + '/stop', w.owner, 'POST');
});

it('sends nothing to a shocker that was unlinked after the next pulse was read', async () => {
  const { w } = b;
  const f = await w.linked();
  await reading(f, w.owner);
  await w.json(f.device + '/link', w.owner, 'DELETE');
  await sleep(1300);
  expect(b.outputs()).toHaveLength(2);
});

it('ends an access by the clock, also between the read and the pulse', async () => {
  const { w } = b;
  const f = await w.linked();
  const expiresAt = Date.now() + 2300;
  const jwt = await w.join(f, 'soon', { ...grant, expiresAt: new Date(expiresAt).toISOString() });
  await w.json(f.device + '/commands', jwt, 'POST', LONG);
  await until(() => b.stops().length, 4000);
  await sleep(1200);
  expect(Math.max(...b.outputs().map((c) => c.at + c.ms))).toBeLessThanOrEqual(expiresAt + 60);
});

it('goes over a cable that was plugged in after the next pulse was read, once Wi-Fi fails', async () => {
  const { w } = b;
  const f = await w.linked();
  await reading(f, w.owner);
  const cable = await phone(w, f, (await cableKey(w, f)).secret);
  w.provider.refuse = (c) => (c.mode === 'stop' ? undefined : 401);
  await until(() => cable.pulses().length);
  await w.json(f.device + '/stop', w.owner, 'POST');
});
