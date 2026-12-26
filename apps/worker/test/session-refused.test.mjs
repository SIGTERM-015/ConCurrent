import { expect, it } from 'vitest';
import { grant, setup, sleep, token, until } from './faults.mjs';

const b = setup();
const shock = (f, durationMs = 600_000, intensity = 40) =>
  b.w.call(f.device + '/commands', b.w.owner, 'POST', { mode: 'shock', intensity, durationMs });

it('sends nothing to the new shocker for a command accepted before a relink', async () => {
  const { w } = b, f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 60_000 });
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 400 } : null);
  const relink = w.call(f.device + '/link', w.owner, 'PUT', { connectionId: f.connection.split('/').at(-1), remoteId: 'shocker:2002' });
  await until(() => b.stops().length);
  await w.faults({ set: { dbDelay: 100 } });
  const cmd = shock(f, 60_000, 50);
  expect((await relink).status).toBe(200);
  expect((await cmd).status).toBe(409);
  await sleep(2500);
  const moved = b.outputs().filter((c) => c.target === '2002');
  await w.call(f.device + '/stop', w.owner, 'POST');
  expect(moved).toEqual([]);
});

/** Sends refused stops so often that one is always being checked, and counts the pulses that still go out. */
async function pulsesDuringRefusedStops(f, jwt, status) {
  const { w } = b;
  await shock(f, 60_000);
  await w.faults({ set: { dbDelay: 200 } });
  const t0 = Date.now();
  const stops = [];
  while (Date.now() - t0 < 5000) {
    stops.push(w.call(f.device + '/stop', jwt, 'POST').then((r) => r.status));
    await sleep(40);
  }
  const pulses = b.outputs().filter((c) => c.at > t0 && c.target === '1001').length;
  await w.faults({ set: { dbDelay: 0 } });
  expect(new Set(await Promise.all(stops))).toEqual(new Set([status]));
  await w.call(f.device + '/stop', w.owner, 'POST');
  return pulses;
}

it('keeps the output of the owner going while a stranger sends stops', async () => {
  const f = await b.w.linked();
  expect(await pulsesDuringRefusedStops(f, token('stranger'), 404)).toBeGreaterThanOrEqual(3);
});

it('keeps the output going while a member who may do nothing sends stops', async () => {
  const f = await b.w.linked();
  const jwt = await b.w.join(f, 'none', { ...grant, view: false, vibrate: false });
  expect(await pulsesDuringRefusedStops(f, jwt, 403)).toBeGreaterThanOrEqual(3);
});
