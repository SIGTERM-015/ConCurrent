import { expect, it } from 'vitest';
import { setup, sleep, until } from './faults.mjs';

const b = setup();

// The budget is per minute, so this runs a little longer than one.
it('stays within 120 OpenShock requests a minute in a rhythm of ten levels a second with rests', { timeout: 90_000 }, async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  const s = await w.live(f);
  for (let i = 0; i < 640; i++) {
    s.send({ type: 'hold', level: i % 4 === 3 ? 0 : 10 + (i % 50) });
    await sleep(100);
  }
  s.lift();
  await until(() => s.last().acknowledgedLevel === 0);
  s.close();
  const at = w.provider.calls.map((c) => c.at);
  const busiest = Math.max(...at.map((from) => at.filter((t) => t >= from && t < from + 60_000).length));
  expect(busiest).toBeLessThanOrEqual(120);
  // It must not stay under the limit by sending next to nothing.
  expect(busiest).toBeGreaterThan(80);
  expect(s.errors()).toEqual([]);
});
