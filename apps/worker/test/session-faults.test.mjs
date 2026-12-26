import { expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

const b = setup();

it('stops even when the database fails', async () => {
  const { w } = b;
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 40, durationMs: 600_000 });
  await sleep(300);
  await w.faults({ set: { dbFail: 1 } });
  const r = await w.call(f.device + '/stop', w.owner, 'POST');
  expect(r.status).toBe(200);
  expect(w.provider.modes()).toEqual(['shock', 'stop']);
  await sleep(1500);
  expect(w.provider.modes()).toEqual(['shock', 'stop']);
});

it('sends nothing once a stop has arrived, even before its sender is checked', async () => {
  const { w } = b;
  const f = await w.linked();
  await w.faults({ set: { dbDelay: 150 } });
  const start = w.call(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 40, durationMs: 600_000 });
  await sleep(200);
  const stop = w.call(f.device + '/stop', w.owner, 'POST');
  await Promise.all([start, stop]);
  const { arrivals } = await w.faults({});
  const t0 = arrivals.find((a) => a.mode === 'stop').at;
  await sleep(1200);
  expect(b.outputs().filter((c) => c.at > t0)).toEqual([]);
});

it('tells the person when a hold cannot start because of the database', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  await w.faults({ set: { dbFail: 1 } });
  s.hold(20);
  await until(() => s.errors().length);
  s.lift();
  await sleep(100);
  s.hold(20);
  await until(() => b.outputs().length);
  s.lift();
  expect(s.errors()[0]).toBe('state_unavailable');
});

it('ends the output when storage fails', async () => {
  const { w } = b;
  const f = await w.linked();
  const jwt = await w.join(f, 'q2', grant);
  await w.faults({ set: { putFail: 1 } });
  const r = await w.call(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 40, durationMs: 2000 });
  expect(r.status).toBe(503);
  expect(w.provider.modes()).toEqual(['vibrate', 'stop']);
  const later = await w.call(f.device + '/commands', jwt, 'POST', { mode: 'vibrate', intensity: 5, durationMs: 500 });
  expect(later.status).toBe(200);
});

it('never moves a running output to a newly linked shocker', async () => {
  const { w } = b;
  const f = await w.linked();
  await w.json(f.device + '/commands', w.owner, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 60_000 });
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 400 } : null);
  const relink = w.call(f.device + '/link', w.owner, 'PUT', { connectionId: f.connection.split('/').at(-1), remoteId: 'shocker:2002' });
  await until(() => b.stops().length);
  const cmd = w.call(f.device + '/commands', w.owner, 'POST', { mode: 'shock', intensity: 50, durationMs: 60_000 });
  expect((await relink).status).toBe(200);
  await cmd;
  await sleep(3000);
  const moved = b.outputs().filter((c) => c.target === '2002');
  await w.call(f.device + '/stop', w.owner, 'POST');
  expect(moved).toEqual([]);
});

it('never moves a new hold to a newly linked shocker', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f, await w.join(f, 'm', grant));
  s.hold(20);
  await until(() => b.outputs().length);
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 400 } : null);
  const relink = w.call(f.device + '/link', w.owner, 'PUT', { connectionId: f.connection.split('/').at(-1), remoteId: 'shocker:2002' });
  await until(() => b.stops().length);
  s.lift();
  await sleep(50);
  s.hold(20);
  await relink;
  await sleep(2500);
  s.close();
  expect(b.outputs().filter((c) => c.target === '2002')).toEqual([]);
});

it('clears the level when a waiting press is cancelled', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  w.provider.delayOf = (c) => (c.mode === 'stop' ? { after: 500 } : null);
  s.send({ type: 'hold', level: 30, mode: 'shock' });
  await until(() => s.last()?.acknowledgedLevel === 30);
  s.send({ type: 'release' });
  await sleep(100);
  s.send({ type: 'hold', level: 30, mode: 'shock' });
  await sleep(100);
  await w.faults({ set: { dbDelay: 300 } });
  await sleep(450);
  s.send({ type: 'release' });
  await sleep(2500);
  s.close();
  expect(s.last().acknowledgedLevel).toBe(0);
});

it('keeps a refused stop in mind when another press was waiting', async () => {
  const { w } = b;
  const f = await w.linked();
  const s = await w.live(f);
  s.send({ type: 'hold', level: 30, mode: 'shock' });
  await until(() => s.last()?.acknowledgedLevel === 30);
  w.provider.refuse = (c) => (c.mode === 'stop' ? 500 : undefined);
  s.send({ type: 'release' });
  await sleep(100);
  s.send({ type: 'hold', level: 30, mode: 'shock' });
  await sleep(100);
  await w.faults({ set: { dbDelay: 300 } });
  await sleep(500);
  s.send({ type: 'release' });
  await sleep(1500);
  const r = await w.call(f.device + '/link', w.owner, 'DELETE');
  s.close();
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ error: 'stop_unconfirmed' });
});
