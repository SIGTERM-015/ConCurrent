import { expect, it } from 'vitest';
import { maxTapMs, tapMs, draw, levelForRing, player, ringLevels } from './touch';

it('gives the outer ring the cap, and a finger past the edge no more than that', () => {
  expect(ringLevels(100)).toEqual([20, 30, 50, 65, 100]);
  expect([0, 0.3, 0.99, 1.4].map((r) => levelForRing(r, 60))).toEqual([12, 18, 60, 60]);
});

it('beats between the two levels and rests at 0', () => {
  const at = player(() => ({ rhythm: 'latido', speed: 100, range: [10, 60] }));
  expect([0, 280, 440, 800, 1100].map(at)).toEqual([60, 0, 40, 0, 60]);
});

it('climbs from the low level to the high one, twice as fast at double speed', () => {
  const at = player(() => ({ rhythm: 'subida', speed: 200, range: [20, 60] }));
  expect([0, 1000, 1500, 2000].map(at)).toEqual([20, 40, 50, 20]);
});

it('keeps its place when the speed changes', () => {
  let speed = 100;
  const at = player(() => ({ rhythm: 'subida', speed, range: [0, 100] }));
  at(0);
  expect(at(2000)).toBe(50);
  speed = 50;
  expect(at(2080)).toBe(51);
});

it('draws inside the range and the time', () => {
  expect(draw([10, 30], 2000, () => 0)).toEqual({ level: 10, ms: 300 });
  expect(draw([10, 30], 2000, () => 1)).toEqual({ level: 30, ms: 2000 });
});

it('a tap never asks for more time than the grant gives, and ends just before the limit', () => {
  const lent = (maxDuration: number | null) => ({ grant: { maxDuration } });
  expect([null, 60, 5, 0.1].map((s) => maxTapMs(lent(s)))).toEqual([10_000, 10_000, 5000, 300]);
  expect([tapMs(lent(null), 8000), tapMs(lent(5), 5000), tapMs(lent(5), 1000)]).toEqual([8000, 4850, 1000]);
});
