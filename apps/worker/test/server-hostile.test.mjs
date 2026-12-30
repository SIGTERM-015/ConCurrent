import { expect, it } from 'vitest';
import { cableKey, phone } from './cable.mjs';
import { setup, sleep, until } from './faults.mjs';
import { endless, never, NUMBER, theirs } from './server.mjs';
import { uuid } from './worker.mjs';

// Whoever runs an OpenShock server of their own may answer late, badly or never.
const b = setup();
const { say, linked, send } = theirs(b);

it.each([['never answers', never], ['never ends its answer', endless]])('a server that %s does not hold up a stop over USB, nor the list of devices', async (_, hostile) => {
  const { w } = b;
  const f = await linked();
  const cable = await phone(w, f, (await cableKey(w, f, NUMBER)).secret);
  for (const path of ['/2/shockers/control', '/1/shockers/' + uuid, '/2/devices/' + uuid + '/lcg']) say(path, hostile);
  const s = await w.live(f);
  s.hold(20);
  await until(() => cable.pulses().length === 2);
  const asked = Date.now();
  expect(await w.json(f.device + '/stop', w.owner, 'POST')).toMatchObject({ stopUnconfirmed: false });
  expect(cable.stops()[0].came - asked).toBeLessThan(300);
  // That server has 3 s to answer, and neither of these waits for it.
  expect(Date.now() - asked).toBeLessThan(1500);
  s.lift();
  // With nothing running a stop goes to every way, and the one that answers is enough.
  const again = Date.now();
  expect(await w.json(f.device + '/stop', w.owner, 'POST')).toMatchObject({ stopUnconfirmed: false });
  expect(Date.now() - again).toBeLessThan(1500);
  // The list does not ask that server: its hub was there when the session last heard of it.
  const listed = Date.now();
  expect((await w.json('/devices')).find(({ id }) => id === f.id)).toMatchObject({ ways: [{ way: 'usb', online: true }, { way: 'wifi', online: true }] });
  expect(Date.now() - listed).toBeLessThan(1000);
  s.close();
});

it('a server that never answers does not keep the session awake', { timeout: 40_000 }, async () => {
  const { w } = b;
  const f = await linked();
  for (const path of ['/2/shockers/control', '/1/shockers/' + uuid]) say(path, endless);
  await send(f, 300);
  await w.json(f.device + '/stop', w.owner, 'POST');
  const born = (await w.faults({ instance: f.id })).instance;
  await sleep(18_000);
  expect((await w.faults({ instance: f.id })).instance).not.toBe(born);
});
