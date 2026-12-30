import { expect, it } from 'vitest';
import { setup, sleep, until } from './faults.mjs';

// OpenShock counts the requests of a person, whichever of their devices they are for. Here each device is in a space of its own,
// with the same token.
const b = setup();
const busiest = (at) => Math.max(...at.map((from) => at.filter((t) => t >= from && t < from + 60_000).length));

// The limit is per minute, so this runs a little longer than one.
it('stays within 120 OpenShock requests a minute with two devices of one account whose level changes all the time', { timeout: 100_000 }, async () => {
  const { w } = b;
  const devices = [await w.linked('openshock'), await w.linked('openshock')];
  const lives = await Promise.all(devices.map((f) => w.live(f)));
  for (let i = 0; i < 640; i++) {
    for (const s of lives) s.send({ type: 'hold', level: 10 + (i % 50) });
    await sleep(100);
  }
  // The stops of both go at once, however much was sent before.
  const asked = Date.now();
  for (const s of lives) s.lift();
  await until(() => b.stops().length === 2);
  expect(b.stops().every(({ at }) => at - asked < 300)).toBe(true);
  await until(() => lives.every((s) => s.last().acknowledgedLevel === 0));
  // The questions whether their hubs are there count too, and there is room for stops that nobody expects.
  expect(busiest(w.provider.requests)).toBeLessThanOrEqual(115);
  // It must not stay under the limit by sending next to nothing.
  expect(busiest(w.provider.requests)).toBeGreaterThan(80);
  for (const s of lives) {
    expect(s.errors()).toEqual([]);
    expect(s.last().stopUnconfirmed).toBe(false);
    s.close();
  }
});
