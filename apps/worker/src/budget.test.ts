import { timingFor } from '@concurrent/drivers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountCount, Budget } from './budget';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const lane = { way: 'wifi' as const, timing: timingFor('openshock'), quota: 'account' };
const { renewMs, changeMs } = lane.timing;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const MINUTES = 4;
/** How often a session asks whether the hub is there, which takes two requests. */
const LOOK_EVERY_MS = 20_000;

/** What each device does all the time: hold one level, change it, or go up and down to nothing, which also takes stops. */
type Use = 'hold' | 'change' | 'rhythm';
/** Feeds `devices` of one account as their sessions do, and says how many requests its busiest minute had and how far apart pulses were. */
async function feed(devices: number, use: Use, answers = true) {
  const account = new AccountCount(changeMs);
  const requests: number[] = [];
  const gaps: number[] = [];
  const end = Date.now() + MINUTES * 60_000;
  const device = async (name: string) => {
    const budget = new Budget(async (_, count, inUse) => {
      await sleep(40);
      if (!answers) throw new Error('gone');
      return account.spend(name, count, inUse);
    });
    const ask = (inUse: boolean, count = 1) => {
      for (let i = 0; i < count; i++) requests.push(Date.now());
      budget.spend(lane, count, inUse);
    };
    let lookedAt = -Infinity;
    await sleep(budget.roomAt(lane) - Date.now());
    while (Date.now() < end) {
      const at = Date.now();
      if (at - lookedAt >= LOOK_EVERY_MS * (1 + budget.others(lane)) && budget.roomAt(lane) <= at) {
        ask(lookedAt > 0, 2);
        lookedAt = at;
      }
      const renewAt = at + budget.timing(lane).renewMs;
      ask(true);
      if (use === 'rhythm') await sleep(200), ask(true);
      await sleep(80);
      const soonest = Math.max(at + changeMs, budget.roomAt(lane));
      await sleep((use === 'hold' ? renewAt : use === 'change' ? Math.min(renewAt, soonest) : soonest) - Date.now());
      gaps.push(Date.now() - at);
    }
    ask(false);
  };
  const log = answers ? null : vi.spyOn(console, 'error').mockImplementation(() => {});
  const all = Promise.all(Array.from({ length: devices }, (_, i) => device('device ' + i)));
  await vi.runAllTimersAsync();
  await all;
  log?.mockRestore();
  return { busiest: Math.max(...requests.map((from) => requests.filter((at) => at >= from && at < from + 60_000).length)), longest: Math.max(...gaps) };
}

it.each([1, 2, 3, 4, 6])('keeps %i devices of one account under 120 requests a minute, whatever they do', async (devices) => {
  for (const use of ['hold', 'change', 'rhythm'] as const) {
    const { busiest } = await feed(devices, use);
    // Room for the stops that nobody expects.
    expect(busiest, use).toBeLessThanOrEqual(115);
    if (use !== 'hold') expect(busiest, use).toBeGreaterThan(90);
  }
});

it('leaves one device alone as it was, and three without a gap between their pulses', async () => {
  const pulses = async (devices: number) => {
    const account = new AccountCount(changeMs);
    const budgets = Array.from({ length: devices }, (_, i) => new Budget(async (_, count, inUse) => account.spend('device ' + i, count, inUse)));
    for (let i = 0; i < 2; i++) for (const budget of budgets) budget.spend(lane, 1, true), await vi.advanceTimersByTimeAsync(1);
    return budgets[0]!.timing(lane);
  };
  expect(await pulses(1)).toEqual(lane.timing);
  expect(await pulses(2)).toMatchObject({ pulseMs: 1400, renewMs: 1400 });
  expect(await pulses(3)).toMatchObject({ pulseMs: 2100, renewMs: 2100 });
  expect(await pulses(4)).toMatchObject({ pulseMs: 2100, renewMs: 2800 });
});

it('gives the whole budget back to a device once the others stopped', async () => {
  const account = new AccountCount(changeMs);
  const [one, other] = ['one', 'other'].map((name) => new Budget(async (_, count, inUse) => account.spend(name, count, inUse))) as [Budget, Budget];
  other.spend(lane, 1, true);
  one.spend(lane, 1, true);
  await vi.advanceTimersByTimeAsync(1);
  expect(one.others(lane)).toBe(1);
  other.spend(lane, 1, false);
  one.spend(lane, 1, true);
  await vi.advanceTimersByTimeAsync(1);
  expect(one.timing(lane)).toEqual(lane.timing);
});

it('goes on as if it was alone when nobody answers for the account', async () => {
  const { busiest, longest } = await feed(1, 'hold', false);
  expect([busiest, longest]).toEqual([56, renewMs]);
  expect(await feed(2, 'hold', false)).toMatchObject({ longest: renewMs });
});
