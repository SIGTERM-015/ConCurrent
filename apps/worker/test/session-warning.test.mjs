import { expect, it } from 'vitest';
import { grant, setup, sleep } from './faults.mjs';

// The vibration before a shock. It lasts half a second, and the shock goes a second after it.
const b = setup();
const all = { ...grant, shock: true };
const shock = { mode: 'shock', intensity: 20, durationMs: 300 };
const sent = () => b.outputs().map((c) => [c.mode, c.intensity, c.ms]);
const WARNING = ['vibrate', 50, 500];
const quiet = (f) => expect.poll(async () => (await b.w.json(f.device + '/state')).mode, { timeout: 4000 }).toBe(null);
const send = async (f, jwt, command = shock) => {
  await b.w.json(f.device + '/commands', jwt, 'POST', command);
  await quiet(f);
};
const uses = async (f) => (await b.w.json(f.device + '/history')).uses.map(({ mode, intensity, durationMs }) => ({ mode, intensity, durationMs }));

it('sends a vibration a second before the shock, which keeps its whole time', async () => {
  const f = await b.w.linked();
  const jwt = await b.w.join(f, 'vera', { ...all, warn: 0, maxDuration: 1.2 });
  await send(f, jwt, { ...shock, durationMs: 5000 });
  expect(sent()[0]).toEqual(WARNING);
  const [warning, first, ...rest] = b.outputs();
  expect(first).toMatchObject({ mode: 'shock', intensity: 20, ms: 1000 });
  expect(first.at - warning.at).toBeGreaterThanOrEqual(990);
  expect(first.at - warning.at).toBeLessThan(1400);
  expect(rest).toHaveLength(1);
  expect(first.ms + rest[0].ms).toBeGreaterThan(1100);
  expect(first.ms + rest[0].ms).toBeLessThanOrEqual(1200);
  // Only what was asked for is in the history.
  expect(await uses(f)).toMatchObject([{ mode: 'shock', intensity: 20 }]);
});

it('goes before every shock, or before the first in a while, and never before anything else', async () => {
  const f = await b.w.linked('openshock');
  const jwt = await b.w.join(f, 'vera', { ...all, warn: 3 });
  await send(f, jwt, { ...shock, mode: 'vibrate' });
  await send(f, jwt);
  await send(f, jwt);
  expect(sent()).toEqual([['vibrate', 20, 300], WARNING, ['shock', 20, 300], ['shock', 20, 300]]);
  await sleep(3000);
  await send(f, jwt);
  expect(sent().slice(4)).toEqual([WARNING, ['shock', 20, 300]]);
  await b.w.json(f.device + '/grants/vera', b.w.owner, 'PUT', { ...all, warn: 0 });
  await send(f, jwt);
  expect(sent().slice(6)).toEqual([WARNING, ['shock', 20, 300]]);
});

it('the owner sets it for everyone else, a public link included, and one person may have it more often', async () => {
  const f = await b.w.linked();
  const { json, owner } = b.w;
  const [vera, leo] = [await b.w.join(f, 'vera', all), await b.w.join(f, 'leo', { ...all, warn: 0 })];
  const link = await json(f.device + '/invitations', owner, 'POST', { kind: 'guest', grant: all }, 201);
  expect(await json(f.device, owner, 'PATCH', { warn: 600 })).toMatchObject({ warn: 600, grant: { shock: true } });
  expect((await json(f.device, owner)).grant).not.toHaveProperty('warn');
  expect(await json(f.device, vera)).toMatchObject({ warn: 600, grant: { warn: 600 } });
  expect((await json('/devices', leo))[0]).toMatchObject({ warn: 600, grant: { warn: 0 } });
  // What was set for each person stays as it was.
  expect(await json(f.device + '/grants/vera')).toEqual(all);
  for (const who of [owner, vera, vera, leo, leo, 'cg_' + link.id]) await send(f, who);
  const S = ['shock', 20, 300];
  expect(sent()).toEqual([S, WARNING, S, S, WARNING, S, WARNING, S, WARNING, S]);
  expect(await json(f.device, owner, 'PATCH', { warn: null })).toMatchObject({ warn: null });
  expect((await json(f.device, vera)).grant).not.toHaveProperty('warn');
  expect((await b.w.call(f.device, vera, 'PATCH', { warn: null })).status).toBe(404);
  expect((await b.w.call(f.device, owner, 'PATCH', { warn: -1 })).status).toBe(400);
});

it('whoever sends may ask for it, under their own limit, and never less than the owner wants', async () => {
  const f = await b.w.linked();
  await send(f, b.w.owner, { ...shock, warn: 0 });
  const vera = await b.w.join(f, 'vera', all);
  await send(f, vera, { ...shock, warn: 0 });
  expect(sent()).toEqual([WARNING, ['shock', 20, 300], ['vibrate', 30, 500], ['shock', 20, 300]]);
  await b.w.json(f.device + '/grants/vera', b.w.owner, 'PUT', { ...all, warn: 0 });
  await send(f, vera, { ...shock, warn: 86_400 });
  expect(sent().slice(4)).toEqual([WARNING, ['shock', 20, 300]]);
});

it('a button keeps what was chosen when it was made', async () => {
  const f = await b.w.linked();
  const key = await b.w.json(f.device + '/keys', b.w.owner, 'POST', { name: 'Widget', shot: { mode: 'vibrate', intensity: 40, durationMs: 500, otherModes: ['shock'], warn: 0 } }, 201);
  await send(f, key.secret);
  await send(f, key.secret, { ...shock, mode: 'vibrate' });
  expect(sent()).toEqual([WARNING, ['shock', 20, 300], ['vibrate', 20, 300]]);
});

it('without a warning that arrives there is no shock, and one that is too strong for the provider goes as strong as the shock', async () => {
  const f = await b.w.linked();
  const vera = await b.w.join(f, 'vera', { ...all, warn: 0 });
  b.w.provider.refuse = (c) => (c.mode === 'vibrate' ? 412 : undefined);
  expect(await b.w.json(f.device + '/commands', vera, 'POST', shock, 502)).toMatchObject({ error: 'send_failed' });
  await sleep(1200);
  expect(sent().some(([mode]) => mode === 'shock')).toBe(false);
  expect(await uses(f)).toEqual([]);
  b.w.provider.reset();
  b.w.provider.refuse = (c) => (c.intensity > 25 ? 412 : undefined);
  await send(f, vera);
  expect(sent()).toEqual([WARNING, ['vibrate', 20, 500], ['shock', 20, 300]]);
});

it('remembers across a restart when the last one was', async () => {
  const f = await b.w.linked();
  const vera = await b.w.join(f, 'vera', { ...all, warn: 600 });
  await send(f, vera);
  await b.w.faults({ crash: f.id });
  await send(f, vera);
  expect(sent()).toEqual([WARNING, ['shock', 20, 300], ['shock', 20, 300]]);
});
