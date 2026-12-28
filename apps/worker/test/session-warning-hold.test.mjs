import { afterEach, expect, it } from 'vitest';
import { grant, setup, sleep, until } from './faults.mjs';

// The vibration before a shock, while someone holds the print.
const b = setup();
const sent = () => b.outputs().map((c) => [c.mode, c.intensity, c.ms]);
const WARNING = ['vibrate', 50, 500];
const uses = async (f) => (await b.w.json(f.device + '/history')).uses.map(({ mode, intensity, durationMs }) => ({ mode, intensity, durationMs }));
const sockets = [];
/** The live control of someone who always has to warn. */
async function open(f) {
  const s = await b.w.live(f, await b.w.join(f, 'vera', { ...grant, shock: true, warn: 0 }));
  sockets.push(s);
  return s;
}
// What one test holds must not go on in the next.
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await sleep(300);
});

it.each([
  ['lets go', (_, s) => s.lift()],
  ['is stopped', (f) => b.w.json(f.device + '/stop', b.w.owner, 'POST')],
  ['is paused', (f) => b.w.json(f.device, b.w.owner, 'PATCH', { paused: true })],
  ['rests', (_, s) => s.hold(0, 'shock')],
])('sends no shock to who is warned when the one who holds %s', async (_, end) => {
  const f = await b.w.linked();
  const s = await open(f);
  s.hold(20, 'shock');
  await until(() => s.last()?.warning);
  expect(s.last()).toMatchObject({ mode: 'shock', requestedLevel: 0, acknowledgedLevel: 0 });
  await end(f, s);
  await sleep(1800);
  expect(sent()).toEqual([WARNING]);
  expect(s.last().warning).toBe(false);
  s.lift();
  await expect.poll(() => uses(f)).toEqual([{ mode: 'vibrate', intensity: 50, durationMs: 500 }]);
});

it('a hold with a length ends by itself, and its shock is never shorter or longer for the warning', async () => {
  const f = await b.w.linked();
  const s = await open(f);
  s.send({ type: 'hold', level: 20, mode: 'shock', forMs: 300 });
  await until(() => sent().length === 2);
  await until(() => s.last().mode === null);
  expect(sent()).toEqual([WARNING, ['shock', 20, 300]]);
  // It says when the shock begins, so that the page knows it is over when it is.
  expect(s.frames.filter((x) => x.type === 'state').map((x) => [x.mode, x.requestedLevel, x.warning]).filter((x, i, all) => String(x) !== String(all[i - 1]))).toEqual([
    [null, 0, false],
    ['shock', 0, true],
    ['shock', 20, false],
    [null, 0, false],
  ]);
  s.lift();
});

it('one hold is one shock: a rhythm has one warning, and a long rest needs another', async () => {
  const f = await b.w.linked();
  const s = await open(f);
  for (let i = 0; i < 8; i++) {
    s.hold(i % 2 ? 0 : 20, 'shock');
    await sleep(600);
  }
  expect(sent().filter(([mode]) => mode === 'vibrate')).toEqual([WARNING]);
  expect(sent().filter(([mode]) => mode === 'shock').length).toBeGreaterThan(1);
  await sleep(3200);
  s.hold(20, 'shock');
  await until(() => sent().filter(([mode]) => mode === 'vibrate').length === 2);
  await until(() => sent().at(-1)[0] === 'shock');
  s.lift();
});

it('the history has the vibration of a shock that never came, also after another use', async () => {
  const f = await b.w.linked();
  const s = await open(f);
  s.hold(10, 'vibrate');
  await until(() => b.outputs().length === 1);
  s.hold(20, 'shock');
  await until(() => s.last().warning);
  s.lift();
  await expect.poll(() => uses(f)).toMatchObject([{ mode: 'vibrate', intensity: 50, durationMs: 500 }, { mode: 'vibrate', intensity: 10, durationMs: expect.any(Number) }]);
  expect(sent().some(([mode]) => mode === 'shock')).toBe(false);
});

it('a hold that turns from vibration into a shock has it too, and the history keeps both', async () => {
  const f = await b.w.linked();
  const s = await open(f);
  s.hold(10, 'vibrate');
  await until(() => b.outputs().length === 1);
  s.hold(20, 'shock');
  await until(() => sent().some(([mode]) => mode === 'shock'));
  expect(sent().filter(([, level]) => level !== 10)).toEqual([WARNING, ['shock', 20, 1000]]);
  s.lift();
  await expect.poll(() => uses(f)).toMatchObject([{ mode: 'shock', intensity: 20, durationMs: expect.any(Number) }, { mode: 'vibrate', intensity: 10, durationMs: expect.any(Number) }]);
});
