// What only this one does: the timers of a hidden tab, and the settings of the hub. Everything else is in cases.test.ts, together
// with the Android app.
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

/** One with OpenShock that is ready, and what it was told. */
function openShock() {
  const sent: string[] = [], changes: Array<HubInfo | null> = [];
  const hub = new Hub((line) => sent.push(line), (info) => changes.push(info));
  const say = (line: string) => hub.heard(new TextEncoder().encode(line + '\r\n'));
  say(hubs.hears.board);
  return { hub, sent, changes, say };
}

it('believes what a hub says of itself once it says the same twice in a row', async () => {
  const { hub, sent, say } = openShock();
  // A lost digit, what is no number, the right one, nothing at all, and the right one twice.
  const answers = ['RmtPin|5', 'RmtPin|1x', 'RmtPin|15', 'RmtPin|15'];
  const pin = hub.says('RmtPin');
  for (const answer of answers) {
    expect(sent.splice(0)).toEqual(['$rftxpin']);
    say('$SYS$|Response|' + answer);
    // What it does not understand is no answer.
    await vi.advanceTimersByTimeAsync(answer.endsWith('x') ? 1000 : 0);
  }
  expect(await pin).toBe('15');
  expect(sent).toEqual([]);
});

it('gives up on a hub that does not say it, and at once on one that went away', async () => {
  const { hub, say } = openShock();
  const silent = hub.says('Hostname');
  await vi.advanceTimersByTimeAsync(5000);
  expect(await silent).toBe(null);
  const gone = hub.says('WiFiInfo|Connected');
  say(hubs.hears.restart);
  expect(await gone).toBe(null);
});

it('of all that a hub says of its network, only whether it is on one is heard', async () => {
  const { hub, say } = openShock();
  const on = hub.says('WiFiInfo|Connected');
  for (let n = 0; n < 2; n++) {
    for (const line of ['RTOSInfo|Free Heap|1234', 'WiFiInfo|SSID|home', 'WiFiInfo|Connected|false', 'WiFiInfo|BSSID|00:11']) say('$SYS$|Response|' + line);
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(await on).toBe('false');
});

it('ends what is on before a hub gets other settings, and sends nothing else until it has started again', async () => {
  const { hub, sent, say } = openShock();
  const to = { shocker: 9, model: 'caixianlin' } as const, answers: boolean[] = [];
  hub.pulse(to, { mode: 'vibrate', intensity: 20, ms: 1000 }, (ok) => answers.push(ok));
  say(hubs.hears.sent);
  const set = hub.set('{"rf":{}}');
  expect(sent).toEqual([hubs.lines['9/caixianlin vibrate 20'], hubs.lines['9/caixianlin stop'], '$jsonconfig {"rf":{}}']);
  expect([hub.ready, hub.info?.firmware]).toEqual([false, 'openshock']);
  hub.pulse(to, { mode: 'vibrate', intensity: 22, ms: 1000 }, (ok) => answers.push(ok));
  // The answer to that stop is not one to the settings.
  say(hubs.hears.sent);
  say('$SYS$|Success|Saved config, restarting...');
  expect(await set).toBe(true);
  expect([hub.info, answers, sent.length]).toEqual([null, [true, false], 3]);
  say(hubs.hears.restart);
  say(hubs.hears.board);
  expect(hub.ready).toBe(true);
});

it.each([
  ['says no', '$SYS$|Error|Failed to save config', false],
  ['says nothing', null, false],
  ['starts again, and what it said got lost', hubs.hears.restart, true],
])('a hub that %s has taken its settings: %s, %s', async (_, line, taken) => {
  const { hub, say } = openShock();
  const set = hub.set('{}');
  if (line) say(line);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await set).toBe(taken);
});

it('gives no settings to a hub with PiShock', async () => {
  const sent: string[] = [];
  const hub = new Hub((line) => sent.push(line), () => {});
  hub.heard(new TextEncoder().encode(hubs.hears.on + '\n'));
  expect([await hub.set('{}'), await hub.says('Hostname'), sent]).toEqual([false, null, []]);
});
