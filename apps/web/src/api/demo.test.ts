import type { LiveFrame, StateFrame } from '@concurrent/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LiveLink } from './client';
import { DemoClient } from './demo';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
type Hold = { level: number; mode: 'vibrate' | 'sound' | 'shock'; warn?: number };

/** A device of the demo with somebody in front, and all that they were told. */
async function open(id: string) {
  const client = new DemoClient();
  const frames: LiveFrame[] = [];
  const link = client.live(id, { onFrame: (frame) => frames.push(frame), onClose: () => {} });
  await pass(100);
  const state = () => frames.filter((f): f is StateFrame => f.type === 'state').at(-1)!;
  return { client, link, frames, state };
}
/** A finger that stays, saying so every 400 ms as the page does. */
async function hold(link: LiveLink, ms: number, message: Hold) {
  for (let at = 0; at < ms; at += 400) {
    link.send({ type: 'hold', ...message });
    await pass(Math.min(400, ms - at));
  }
}

it('sends no more than was allowed, and is never on a device', async () => {
  const { link, state } = await open('band-ines');
  await hold(link, 500, { level: 90, mode: 'vibrate' });
  expect(state()).toMatchObject({ simulated: true, mode: 'vibrate', acknowledgedLevel: 60, way: null, busy: false });
  link.send({ type: 'release' });
  await pass(100);
  expect(state()).toMatchObject({ simulated: true, mode: null, requestedLevel: 0, acknowledgedLevel: 0 });
});

it('ends a hold after the time that was allowed', async () => {
  const { link, state } = await open('band-ines');
  await hold(link, 14_500, { level: 20, mode: 'vibrate' });
  expect(state().acknowledgedLevel).toBe(20);
  await hold(link, 1500, { level: 20, mode: 'vibrate' });
  expect(state().acknowledgedLevel).toBe(0);
});

it('vibrates again before a shock when the last one never came', async () => {
  const { link, frames, state } = await open('collar-yours');
  const shock = { level: 20, mode: 'shock', warn: 600 } as const;
  await hold(link, 300, shock);
  expect(state()).toMatchObject({ warning: true, acknowledgedLevel: 0 });
  link.send({ type: 'release' });
  await pass(100);
  frames.length = 0;
  await hold(link, 1500, shock);
  expect(frames.some((f) => f.type === 'state' && f.warning)).toBe(true);
  expect(state()).toMatchObject({ mode: 'shock', warning: false, acknowledgedLevel: 20 });
  // This one came, so the next needs no other for a while.
  link.send({ type: 'release' });
  await pass(5000);
  frames.length = 0;
  await hold(link, 300, shock);
  expect(frames.some((f) => f.type === 'state' && f.warning)).toBe(false);
});

it('writes down what was sent: a rhythm with its rests is one, and another mode is another', async () => {
  const { client, link } = await open('collar-yours');
  const before = (await client.history('collar-yours')).uses.length;
  for (const level of [20, 0, 35, 0, 10]) await hold(link, 400, { level, mode: 'vibrate' });
  await hold(link, 800, { level: 15, mode: 'sound' });
  link.send({ type: 'release' });
  await pass(100);
  const { uses } = await client.history('collar-yours');
  expect(uses).toHaveLength(before + 2);
  expect(uses.slice(0, 2)).toMatchObject([{ who: 'owner', mode: 'sound', intensity: 15 }, { who: 'owner', mode: 'vibrate', intensity: 35 }]);
  for (const [use, ms] of [[uses[0]!, 800], [uses[1]!, 2000]] as const) expect(Math.abs(use.durationMs! - ms)).toBeLessThan(200);
});

it('ends what is being sent when it is taken off', async () => {
  const { client, link, state } = await open('collar-yours');
  await hold(link, 500, { level: 20, mode: 'vibrate' });
  await client.updateDevice('collar-yours', { worn: false });
  await pass(100);
  expect(state().acknowledgedLevel).toBe(0);
  expect((await client.history('collar-yours')).uses[0]!.durationMs).not.toBe(null);
});
