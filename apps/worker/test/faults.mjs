import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import { startWorker } from './worker.mjs';
export { sleep, token, until } from './worker.mjs';
export const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 30, maxDuration: 60, cooldown: 0, games: false, webhooks: false };
/** A Worker for the tests of a file, with everything of `startWorker` in it once they run. `bindings` are settings on top of the usual ones. */
export function setup(bindings) {
  const box = {};
  beforeAll(async () => {
    const w = await startWorker(bindings);
    Object.assign(box, w, { w });
  });
  afterAll(() => box.w?.dispose());
  beforeEach(async () => {
    box.w.provider.reset();
    await box.w.faults({ set: { dbDelay: 0, dbFail: 0, putFail: 0, hubDelay: 0, lookFail: 0, tellFail: 0, tokenDelay: 0, tokenFail: 0, endFail: 0, countDelay: 0, countFail: false, arrivals: [] } });
  });
  box.outputs = () => box.w.provider.calls.filter((c) => c.mode !== 'stop');
  box.stops = () => box.w.provider.calls.filter((c) => c.mode === 'stop');
  /** Resolves once nothing is on. */
  box.quiet = (f) => expect.poll(async () => (await box.w.json(f.device + '/state')).mode, { timeout: 4000 }).toBe(null);
  /** Another device in the space of `f`. */
  box.another = async (f, name = 'Second', kind = 'pishock') => {
    const { id } = await box.w.json(f.space + '/devices', box.w.owner, 'POST', { name, kind }, 201);
    return { space: f.space, device: '/devices/' + id, id, kind };
  };
  return box;
}
