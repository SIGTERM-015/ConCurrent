import { expect, it } from 'vitest';
import { setup, sleep, until } from './faults.mjs';

const b = setup();

it('keeps the way to a worn device open with nobody looking, and lets go of one taken off', { timeout: 60_000 }, async () => {
  const { w } = b;
  const [on, off, unsaid] = [await w.linked(), await w.linked(), await w.linked()];
  w.provider.broker = 'up';
  const wear = (f, worn) => w.json(f.device, w.owner, 'PATCH', { worn });
  const send = (f, intensity) => w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity, durationMs: 300 });
  await wear(on, true);
  await wear(off, true);
  // Devices start as worn, so the first command says as much.
  await send(unsaid, 10);
  await until(() => w.provider.brokers.size === 3);
  await wear(off, false);
  // The connection closes after 30 s without use.
  await sleep(36_000);
  expect(w.provider.brokers.size).toBe(2);
  w.provider.calls.length = 0;
  await send(on, 20);
  await send(unsaid, 30);
  expect(b.outputs()).toMatchObject([{ via: 'broker', intensity: 20 }, { via: 'broker', intensity: 30 }]);
});
