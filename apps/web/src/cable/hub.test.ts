// Only what the timers of a hidden tab do. Everything else that a hub does is in cases.test.ts, together with the Android app.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import hubs from '../../../../packages/core/test/cases/hub.json';
import { Hub, type HubInfo } from './hub';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
/** Time goes by in a hidden tab, whose timers are late. */
const passUnnoticed = (ms: number) => {
  const now = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => now() + ms);
};

it('gets no old pulse and does not hold up a stop when the timers of the page are late', () => {
  const sent: string[] = [], changes: Array<HubInfo | null> = [], answers: Record<string, boolean> = {};
  const hub = new Hub((line) => sent.push(line), (info) => changes.push(info));
  const say = (line: string) => hub.heard(new TextEncoder().encode(line + '\n'));
  const ready = () => say(hubs.hears.on);
  const took = () => say('Received JSON: ' + sent.at(-1));
  const vibrate = (id: number, level: number) => hub.pulse({ shocker: id }, { mode: 'vibrate', intensity: level, ms: 1000 }, (ok) => (answers[`${id} at ${level}`] = ok));
  const stop = (id: number) => hub.stop({ shocker: id }, (ok) => (answers[`${id} stop`] = ok));
  ready();
  vibrate(420, 20);
  vibrate(421, 50);
  passUnnoticed(999);
  took();
  expect(sent.at(-1)).toBe(hubs.lines['421 vibrate 50']);
  vi.restoreAllMocks();
  vibrate(420, 21);
  passUnnoticed(1000);
  took();
  expect(answers['420 at 21']).toBe(false);
  expect(sent).toHaveLength(2);
  vi.restoreAllMocks();
  vibrate(420, 22);
  // It never says that it took this one, and nobody notices until the next order comes.
  passUnnoticed(1000);
  stop(420);
  expect(answers).toMatchObject({ '420 at 22': false, '420 stop': false });
  expect(changes.at(-1)).toBe(null);
  ready();
  expect(sent.at(-1)).toBe(hubs.lines['420 stop']);
});
