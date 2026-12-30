import { expect, it } from 'vitest';
import { plugged } from './cable.mjs';
import { grant, setup, sleep, until } from './faults.mjs';

// What somebody who may only look can make this server do: stop, look, and be refused.
const b = setup();
const looks = { ...grant, vibrate: false };
const vibrate = { mode: 'vibrate', intensity: 20, durationMs: 300 };
const stop = (f, jwt = b.w.owner, status = 200) => b.w.json(f.device + '/stop', jwt, 'POST', undefined, status);
const rows = async (f) => (await b.w.db.prepare('SELECT actor,outcome FROM audit_log WHERE deviceId=? ORDER BY id').bind(f.id).all()).results;
const together = (count, what) => Promise.all(Array.from({ length: count }, what));

it('answers a flood of stops from somebody who may only look, and sends few of them on', async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  const vera = await w.join(f, 'vera', looks);
  for (let i = 0; i < 6; i++) for (const state of await together(10, () => stop(f, vera))) expect(state).toMatchObject({ mode: null, stopUnconfirmed: false });
  expect(b.stops().length).toBeGreaterThan(0);
  expect(b.stops().length).toBeLessThanOrEqual(8);
  // The first one of anybody else goes out, however many there were.
  const before = b.stops().length;
  await stop(f);
  expect(b.stops()).toHaveLength(before + 1);
  expect((await rows(f)).filter(({ actor }) => actor === 'member:vera').length).toBeLessThanOrEqual(21);
});

it('counts everybody with one public link together', async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  const { code } = await w.invite(f, { kind: 'guest', grant: looks });
  for (let i = 0; i < 30; i++) await stop(f, `cg_${code}_visitor${i}`);
  expect(b.stops().length).toBeLessThanOrEqual(8);
});

it('refused commands in between do not let more stops through, nor more rows', async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  const vera = await w.join(f, 'vera', looks);
  // Slow, so that a command is always being checked when a stop comes.
  await w.faults({ set: { dbDelay: 20 } });
  for (let i = 0; i < 8; i++) await together(10, (_, n) => (n % 2 ? stop(f, vera) : w.call(f.device + '/commands', vera, 'POST', vibrate)));
  expect(b.outputs()).toEqual([]);
  expect(b.stops().length).toBeLessThanOrEqual(8);
  expect((await rows(f)).length).toBeLessThanOrEqual(21);
});

it('a stop that is answered with the last one still cancels a command that is being checked', async () => {
  const { w } = b;
  const f = await w.linked();
  for (let i = 0; i < 10; i++) await stop(f);
  const before = b.stops().length;
  await w.faults({ set: { dbDelay: 200 } });
  const command = w.call(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 5000 });
  await until(async () => (await w.faults({})).arrivals.length > 10);
  await w.faults({ set: { dbDelay: 0 } });
  await stop(f);
  expect((await command).status).toBe(409);
  await sleep(300);
  expect(b.outputs()).toEqual([]);
  expect(b.stops()).toHaveLength(before);
});

it('sends every stop on while something runs, and while the last one was not confirmed', async () => {
  const { w } = b;
  const f = await w.linked('openshock', 'every stop');
  const vera = await w.join(f, 'vera', looks);
  for (let i = 0; i < 10; i++) await stop(f, vera);
  await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 30_000 });
  let before = b.stops().length;
  await stop(f, vera);
  expect(b.stops()).toHaveLength(before + 1);
  expect((await rows(f)).at(-1)).toEqual({ actor: 'member:vera', outcome: 'stopped' });
  // Nobody confirms these, so none of them is answered with another.
  await w.json(f.device + '/commands', w.owner, 'POST', { ...vibrate, durationMs: 30_000 });
  w.provider.refuse = (c) => (c.mode === 'stop' ? 429 : undefined);
  await stop(f, vera, 502);
  for (let i = 0; i < 3; i++) {
    before = b.stops().length;
    await stop(f, vera, 502);
    expect(b.stops()).toHaveLength(before + 1);
  }
});

it('sends a stop on again when the last one was confirmed a while ago, because another app may use the device', { timeout: 30_000 }, async () => {
  const { w } = b;
  const f = await w.linked();
  const vera = await w.join(f, 'vera', looks);
  for (let i = 0; i < 10; i++) await stop(f, vera);
  const before = b.stops().length;
  await sleep(10_500);
  await stop(f, vera);
  expect(b.stops()).toHaveLength(before + 1);
});

it('says why each command is refused, and does not write all of them down', async () => {
  const { w } = b;
  const f = await w.linked();
  const vera = await w.join(f, 'vera', looks);
  for (let i = 0; i < 5; i++) for (const answer of await together(10, () => w.json(f.device + '/commands', vera, 'POST', vibrate, 403))) expect(answer).toEqual({ error: 'mode_denied' });
  expect((await rows(f)).length).toBe(20);
  // Those of anybody else are written, and what is felt always is.
  const leo = await w.join(f, 'leo', grant);
  await w.json(f.device + '/commands', leo, 'POST', { ...vibrate, mode: 'shock' }, 403);
  await w.json(f.device + '/commands', leo, 'POST', vibrate);
  await b.quiet(f);
  expect((await rows(f)).slice(20)).toEqual([{ actor: 'member:leo', outcome: 'mode_denied' }, { actor: 'member:leo', outcome: 'sent' }]);
});

/** A device whose hub was offline for OpenShock when it was linked. */
async function offline(link) {
  b.w.provider.gateway = 404;
  const made = await link();
  b.w.provider.gateway = 404;
  return made;
}
const listed = async (f) => (await b.w.json('/devices')).find(({ id }) => id === f.id);
const told = (s) => s.frames.filter(({ type }) => type === 'access').length;

it('the list of devices asks OpenShock nothing, says what the session knows of the hub, and is read again when that changes', { timeout: 40_000 }, async () => {
  const { w } = b;
  const { f, cable } = await offline(() => plugged(w, undefined, 'openshock'));
  cable.ws.close(1000);
  await until(() => cable.closed());
  w.provider.requests.length = 0;
  for (let i = 0; i < 5; i++) expect(await listed(f)).toMatchObject({ online: false, ways: [{ way: 'usb', online: false }, { way: 'wifi', online: false }] });
  expect(w.provider.requests).toEqual([]);

  // A page that opens makes the session ask.
  w.provider.gateway = 200;
  const s = await w.live(f);
  await until(() => told(s) === 1);
  expect(await listed(f)).toMatchObject({ online: true, ways: [{ way: 'usb', online: false }, { way: 'wifi', online: true }] });
  // That it is there holds for 20 seconds.
  w.provider.gateway = 404;
  s.send({ type: 'ready' });
  await sleep(300);
  expect(w.provider.looks).toBe(1);
  await sleep(20_000);
  s.send({ type: 'ready' });
  await until(() => told(s) === 2);
  expect(await listed(f)).toMatchObject({ online: false });
  s.close();
});

it('does not say that a hub is offline when nobody asked for it yet', async () => {
  const { w } = b;
  const f = await w.linked('openshock');
  await w.faults({ crash: f.id });
  expect(await listed(f)).toMatchObject({ linked: true, online: null, ways: [{ way: 'wifi', online: null }] });
  expect(w.provider.requests).toEqual([]);
});

it('somebody who only looks cannot make this server ask OpenShock all the time', async () => {
  const { w } = b;
  const f = await offline(() => w.linked('openshock'));
  const vera = await w.join(f, 'vera', looks);
  const before = w.provider.looks;
  const s = await w.live(f, vera);
  for (let i = 0; i < 40; i++) {
    s.send({ type: 'ready' });
    await w.json(f.device, vera);
  }
  expect(w.provider.looks - before).toBeLessThanOrEqual(6);
  expect(await w.json(f.device, vera)).toMatchObject({ online: false });
  s.close();
});
