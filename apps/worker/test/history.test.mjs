import { beforeAll, expect, it } from 'vitest';
import { grant as usual, setup, sleep, token, until } from './faults.mjs';

const owner = token('owner');
const grant = { ...usual, sound: true, shock: true, maxIntensity: 60 };
const vibrate = { mode: 'vibrate', intensity: 20, durationMs: 300 };
const b = setup();
let w, call, json, provider;
beforeAll(() => void ({ w, call, json, provider } = b));

const uses = async (f) => (await json(f.device + '/history')).uses;
const { quiet } = b;
/** Polls, because the end of a use is written after the device was told to stop. */
const ended = (f, expected) => expect.poll(() => uses(f), { timeout: 3000 }).toMatchObject(expected);

it('tells the owner who used the device, as they called them, with what and for how long', async () => {
  const f = await w.fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'vera', name: 'Vera' }, 201);
  await json(f.device + '/grants/vera', owner, 'PUT', grant);
  const vera = token('vera');
  const widget = await json(f.device + '/keys', vera, 'POST', { name: 'Widget', shot: vibrate }, 201);
  const link = await w.invite(f, { kind: 'guest', name: 'Party', grant });
  const key = await w.invite(f, { kind: 'key', grant });
  const send = async (who, command) => {
    await json(f.device + '/commands', who, 'POST', command);
    await quiet(f);
  };
  expect(await json(f.device)).toMatchObject({ lastUse: null });
  expect(await json(f.device + '/history')).toEqual({ uses: [], next: null });
  await send(owner, { ...vibrate, mode: 'sound', intensity: 100 });
  // Over the limit: what counts is what reached the device.
  await send(vera, { ...vibrate, mode: 'shock', intensity: 90 });
  await send(widget.secret, vibrate);
  await send('cg_' + link.code, vibrate);
  await send('cc_sk_' + key.code, vibrate);
  await ended(f, [
    { who: 'key', name: null, app: null, mode: 'vibrate', intensity: 20, durationMs: 300 },
    { who: 'guest', name: 'Party', mode: 'vibrate', intensity: 20, durationMs: 300 },
    { who: 'member', name: 'Vera', mode: 'vibrate', intensity: 20, durationMs: 300 },
    { who: 'member', name: 'Vera', mode: 'shock', intensity: 60, durationMs: 300 },
    { who: 'owner', name: null, mode: 'sound', intensity: 100, durationMs: 300 },
  ]);
  expect(await json(f.device)).toMatchObject({ lastUse: { who: 'key', mode: 'vibrate', intensity: 20 } });

  // The name stays as it was then, also after they are gone.
  await json(f.space + '/members/vera', owner, 'DELETE', undefined, 204);
  expect((await uses(f))[3]).toMatchObject({ who: 'member', name: 'Vera' });
});

it('is for the owner only', async () => {
  const f = await w.fixture();
  const vera = await w.join(f, 'vera', grant);
  await json(f.device + '/commands', owner, 'POST', vibrate);
  expect(await json(f.device + '/history', vera, 'GET', undefined, 404)).toEqual({ error: 'device_not_found' });
  expect(await json(f.device, vera)).toMatchObject({ lastUse: null });
  const phone = await json(f.device + '/keys', owner, 'POST', { name: 'Phone', notice: { push: 'https://fcm.googleapis.com/fcm/send/a' } }, 201);
  expect(await json(f.device, phone.secret)).toMatchObject({ lastUse: { who: 'owner', intensity: 20 } });
  expect((await call(f.device + '/history', phone.secret)).status).toBe(403);
});

it('has nothing of what was refused, did not arrive or only stopped', async () => {
  const f = await w.linked();
  const vera = await w.join(f, 'vera', { ...grant, shock: false });
  await json(f.device + '/commands', vera, 'POST', { ...vibrate, mode: 'shock' }, 403);
  provider.refuse = ({ mode }) => (mode === 'vibrate' ? 500 : undefined);
  await json(f.device + '/commands', vera, 'POST', vibrate, 502);
  await json(f.device + '/stop', vera, 'POST');
  expect(await uses(f)).toEqual([]);
  expect((await w.db.prepare('SELECT outcome FROM audit_log WHERE deviceId=? ORDER BY id').bind(f.id).all()).results.map((r) => r.outcome)).toEqual(['mode_denied', 'send_failed', 'stopped']);
});

it('says the highest level of a hold and how long it took, once it ends', async () => {
  const f = await w.linked();
  const vera = await w.join(f, 'vera', grant);
  const s = await w.live(f, vera);
  s.hold(10);
  await until(() => provider.calls.some((c) => c.intensity === 10));
  await expect.poll(() => uses(f)).toMatchObject([{ mode: 'vibrate', intensity: 10, durationMs: null }]);
  for (const level of [40, 15]) {
    s.hold(level);
    await until(() => provider.calls.some((c) => c.intensity === level));
  }
  s.lift();
  await ended(f, [{ mode: 'vibrate', intensity: 40, durationMs: expect.any(Number) }]);
  const [{ durationMs }] = await uses(f);
  const [first] = provider.calls;
  const stop = provider.calls.find((c) => c.mode === 'stop');
  expect(Math.abs(durationMs - (stop.at - first.at))).toBeLessThan(300);
  s.close();
});

it('does not let a shock hide behind the vibration it began as', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(50);
  await until(() => provider.modes().includes('vibrate'));
  s.hold(20, 'shock');
  await until(() => provider.modes().includes('shock'));
  s.lift();
  await ended(f, [
    { mode: 'shock', intensity: 20, durationMs: expect.any(Number) },
    { mode: 'vibrate', intensity: 50, durationMs: expect.any(Number) },
  ]);
  s.close();
});

it('counts a shock whose answer came after the stop', async () => {
  const f = await w.linked();
  provider.delayOf = ({ mode }) => (mode === 'shock' ? { after: 400 } : null);
  const sent = call(f.device + '/commands', owner, 'POST', { mode: 'shock', intensity: 30, durationMs: 5000 });
  await until(() => provider.modes().includes('shock'));
  await json(f.device + '/stop', owner, 'POST');
  await sent;
  await ended(f, [{ mode: 'shock', intensity: 30 }]);
  expect((await uses(f))[0].durationMs).toBeLessThan(1000);
});

it('is read in pages', async () => {
  const f = await w.fixture();
  const spaceId = f.space.split('/').pop();
  const insert = w.db.prepare("INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome,who,name) VALUES (?,?,?,'member:vera',?,?,'member','Vera')");
  await w.db.batch(Array.from({ length: 120 }, (_, i) => insert.bind(Date.now(), spaceId, f.id, JSON.stringify({ mode: 'vibrate', intensity: i % 100, durationMs: 100 }), i % 2 ? 'cooldown' : 'sent')));
  const first = await json(f.device + '/history');
  expect(first.uses).toHaveLength(50);
  const second = await json(f.device + '/history?before=' + first.next);
  expect(second.uses).toHaveLength(10);
  expect(second.next).toBe(null);
  const ids = [...first.uses, ...second.uses].map((use) => use.id);
  expect(ids).toEqual([...new Set(ids)].sort((a, b) => b - a));
  for (const before of ['x', '0', '1.5']) expect(await json(f.device + '/history?before=' + before, owner, 'GET', undefined, 400)).toEqual({ error: 'invalid_before' });
});

it('ends 30 days ago, also when the daily clean-up is late', async () => {
  const f = await w.fixture();
  const insert = w.db.prepare("INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome,who) VALUES (?,'s',?,'member:owner',?,'sent','owner')");
  const row = (days, intensity) => insert.bind(Date.now() - days * 86_400_000, f.id, JSON.stringify({ mode: 'vibrate', intensity, durationMs: 100 }));
  await row(31, 31).run();
  expect(await uses(f)).toEqual([]);
  expect(await json(f.device)).toMatchObject({ lastUse: null });
  await row(29, 29).run();
  expect(await uses(f)).toMatchObject([{ intensity: 29 }]);
});

it('leaves out what was written before the history, whose highest level nobody knows', async () => {
  const f = await w.fixture();
  await w.db.prepare("INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome) VALUES (?,'s',?,'member:owner','{\"mode\":\"shock\",\"intensity\":5,\"durationMs\":100}','sent')").bind(Date.now(), f.id).run();
  expect(await uses(f)).toEqual([]);
});

it('wakes the phone at once for the first use, and once more for all that follow', async () => {
  const f = await w.fixture();
  await json(f.device + '/keys', owner, 'POST', { name: 'Phone', notice: { push: 'https://fcm.googleapis.com/fcm/send/a' } }, 201);
  const asked = Date.now();
  await json(f.device + '/commands', owner, 'POST', vibrate);
  await until(() => provider.pushes.length === 1, 1000);
  expect(provider.pushes[0].body.length).toBe(0);
  for (let i = 0; i < 4; i++) await json(f.device + '/commands', owner, 'POST', vibrate);
  await sleep(1000);
  expect(provider.pushes).toHaveLength(1);
  await until(() => provider.pushes.length === 2, 12_000);
  expect(Date.now() - asked).toBeGreaterThan(9000);
  await sleep(500);
  expect(provider.pushes).toHaveLength(2);
}, 20_000);

it('forgets the address of a phone that is gone', async () => {
  const f = await w.fixture();
  const { id } = await json(f.device + '/keys', owner, 'POST', { name: 'Phone', notice: { push: 'https://fcm.googleapis.com/fcm/send/gone' } }, 201);
  provider.pushStatus = 410;
  await json(f.device + '/commands', owner, 'POST', vibrate);
  await expect.poll(() => w.db.prepare('SELECT push FROM device_keys WHERE id=?').bind(id).first('push')).toBe(null);
});

it('keeps what a restart cut, with the time until then', async () => {
  const f = await w.linked();
  const s = await w.live(f);
  s.hold(30);
  // The second pulse saves the row of the use.
  await until(() => provider.calls.filter((c) => c.mode === 'vibrate').length >= 3);
  s.freeze();
  await w.faults({ crash: f.id });
  await ended(f, [{ mode: 'vibrate', intensity: 30, durationMs: expect.any(Number) }]);
  expect(await uses(f)).toHaveLength(1);
});
