import { expect, it } from 'vitest';
import { cableKey, onlyUsb } from './cable.mjs';
import { setup, sleep, until } from './faults.mjs';
import { HOME, NUMBER, theirs } from './server.mjs';
import { uuid } from './worker.mjs';

// A device is one shocker, whichever way: a cable that is pulled out must not move what somebody feels to somebody else.
const b = setup();
const { say, publish, store, linked } = theirs(b);

const OTHER = '22222222-3333-4444-8555-666666666666';
const ways = async (f) => (await b.w.json(f.device)).ways.map(({ way }) => way);
const link = (f, connectionId, remoteId, status) => b.w.json(f.device + '/link', b.w.owner, 'PUT', { connectionId, remoteId }, status);

it('a shocker whose number nobody says takes the place of the one on the cable, and never takes over from it', async () => {
  const { w } = b;
  const { f, cable } = await onlyUsb(w, undefined, 'openshock');
  publish();
  const { id } = await store(f, HOME);
  // OpenShock answers 404 for the id of one that somebody shares.
  say('/1/shockers/' + OTHER, () => Response.json({}, { status: 404 }));
  const sent = [];
  say('/2/shockers/control', async (r) => (sent.push(...(await r.json()).shocks), Response.json({})));
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 5000 });
  await until(() => cable.pulses().length >= 1);
  expect((await link(f, id, OTHER)).ways.map(({ way }) => way)).toEqual(['wifi']);
  await until(() => cable.closed());
  await sleep(1500);
  expect(sent.filter(({ type }) => type !== 'Stop')).toEqual([]);
  // And no cable next to it, for the same reason.
  expect(await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker: 12345 } }, 409)).toEqual({ error: 'unknown_shocker' });
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 300 });
  expect(sent.filter(({ type }) => type !== 'Stop').map(({ id }) => id)).toEqual([OTHER]);
});

it('while its server fails nothing is known of the number, so a device with a cable stays as it was', async () => {
  const { w } = b;
  const { f } = await onlyUsb(w, undefined, 'openshock');
  publish();
  const { id } = await store(f, HOME);
  say('/1/shockers/' + uuid, () => Response.json({}, { status: 500 }));
  expect(await link(f, id, uuid, 502)).toMatchObject({ error: 'provider_error' });
  expect(await ways(f)).toEqual(['usb']);
  publish();
  // The cable was of another one.
  await link(f, id, uuid);
  expect(await ways(f)).toEqual(['wifi']);
  // Without a cable there is nothing to mix up, and it can be linked all the same.
  say('/1/shockers/' + uuid, () => Response.json({}, { status: 500 }));
  await link(f, id, uuid);
  expect(await w.json(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker: NUMBER } }, 502)).toMatchObject({ error: 'provider_error' });
  expect(await ways(f)).toEqual(['wifi']);
});

it('a cable key that is made while the device is linked to another shocker is for that one or for none', async () => {
  const { w } = b;
  const f = await linked();
  say('/1/shockers/' + OTHER, () => Response.json({ data: { device: uuid, rfId: 888, model: 'PetTrainer' } }));
  const slow = () => {
    let waits;
    const waiting = new Promise((done) => (waits = done));
    say('/1/shockers/' + uuid, async () => (waits(), await sleep(300), Response.json({ data: { device: uuid, rfId: NUMBER, model: 'PetTrainer' } })));
    return waiting;
  };
  const asked = slow();
  const key = w.call(f.device + '/keys', w.owner, 'POST', { name: 'Pixel', cable: { shocker: NUMBER } });
  await asked;
  await link(f, f.connection.id, OTHER);
  expect((await key).status).toBe(409);
  expect(await ways(f)).toEqual(['wifi']);
  // Unlinked meanwhile, it is the only one that there is.
  await link(f, f.connection.id, uuid);
  const again = slow();
  const second = cableKey(w, f, NUMBER);
  await again;
  await w.json(f.device + '/link', w.owner, 'DELETE');
  await second;
  expect(await ways(f)).toEqual(['usb']);
});

it('whoever makes a key says its id, and can revoke it without the answer', async () => {
  const { w } = b;
  const f = await w.fixture('openshock');
  const id = crypto.randomUUID();
  const make = (status) => w.json(f.device + '/keys', w.owner, 'POST', { id, name: 'Chrome', cable: { shocker: NUMBER } }, status);
  expect(await make(201)).toMatchObject({ id });
  expect(await make(409)).toEqual({ error: 'key_exists' });
  await w.json(f.device + '/keys/' + id, w.owner, 'DELETE', undefined, 204);
  expect(await w.json(f.device + '/keys')).toEqual([]);
  expect(await w.json(f.device + '/keys/' + id, w.owner, 'DELETE', undefined, 404)).toEqual({ error: 'key_not_found' });
});
