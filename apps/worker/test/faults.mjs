import { afterAll, beforeAll, beforeEach } from 'vitest';
import { startWorker } from './worker.mjs';
export { sleep, token, until } from './worker.mjs';
export const grant = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 30, maxDuration: 60, cooldown: 0, games: false, webhooks: false };
export function setup() {
  const box = {};
  beforeAll(async () => void (box.w = await startWorker()));
  afterAll(() => box.w?.dispose());
  beforeEach(async () => {
    box.w.provider.reset();
    await box.w.faults({ set: { dbDelay: 0, dbFail: 0, putFail: 0, arrivals: [] } });
  });
  box.outputs = () => box.w.provider.calls.filter((c) => c.mode !== 'stop');
  box.stops = () => box.w.provider.calls.filter((c) => c.mode === 'stop');
  return box;
}
