import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Allowance } from './limits';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('lets each person go a few times at once, then now and then, and remembers it over a restart', () => {
  let kept: Parameters<Allowance['restore']>[0];
  const make = () => new Allowance(3, 1000, (used) => void (kept = structuredClone(used)));
  const before = make();
  expect([1, 2, 3, 4].map(() => before.take('vera'))).toEqual([true, true, true, false]);
  expect(before.take('leo')).toBe(true);
  const after = make();
  after.restore(kept);
  expect(after.take('vera')).toBe(false);
  vi.advanceTimersByTime(1000);
  expect([after.take('vera'), after.take('vera')]).toEqual([true, false]);
  vi.advanceTimersByTime(60_000);
  after.take('leo');
  expect([...kept!.keys()]).toEqual(['leo']);
});
