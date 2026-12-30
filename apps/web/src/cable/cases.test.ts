// What the hub and the relay do here and in the Android app: HubCasesTest.kt runs the same files.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../packages/core/test/cases/cable-messages.json';
import hubs from '../../../../packages/core/test/cases/hub.json';
import { Hub, type HubInfo, type Pulse, type Target } from './hub';
import type { CableKey } from './keys';
import { Relay, type CableHandlers } from './relay';

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-28T20:15:00Z') }));
afterEach(() => vi.useRealTimers());

const bytes = (text: string) => new TextEncoder().encode(text);
const show = (info: HubInfo | null) => {
  for (const secret of ['hunter2', 'pairing']) expect(JSON.stringify(info)).not.toContain(secret);
  return info ? [info.firmware, info.name, ...(info.firmware === 'pishock' ? info.shockers.map(({ id, paused }) => `${id}${paused ? '!' : ''}`) : [])].join(' ') : 'none';
};
const TOOK = (line: string) => (line.startsWith('$') ? '$SYS$|Success|Command sent' : 'Received JSON: ' + line);

function run(steps: ReadonlyArray<readonly unknown[]>) {
  const lines: Record<string, string> = hubs.lines, hears: Record<string, string> = hubs.hears;
  let last = '', sent: string[] = [], answers: Record<string, boolean> = {}, changes: string[] = [];
  const hub = new Hub((line) => sent.push((last = line)), (info) => changes.push(show(info)));
  const say = (text: string, piece = 1000) => {
    const all = bytes(`${hears[text] ?? text}\r\n`);
    for (let i = 0; i < all.length; i += piece) hub.heard(all.slice(i, i + piece));
  };
  const order = (name: string) => {
    const [who = '', mode, level, ms = 1000] = name.split(' '), [shocker, model] = who.split('/');
    const to = { shocker: Number(shocker), ...(model && { model }) } as Target;
    const done = (ok: boolean) => void (answers[name] = ok);
    if (mode === 'stop') hub.stop(to, done);
    else hub.pulse(to, { mode: mode as Pulse['mode'], intensity: Number(level), ms: Number(ms) }, done);
  };
  for (const [index, [what, value]] of steps.entries()) {
    const at = `step ${index + 1}, ${what}`;
    if (what === 'say') say(value as string);
    else if (what === 'pieces') say(value as string, 7);
    else if (what === 'took') say(TOOK(last));
    else if (what === 'order') order(value as string);
    else if (what === 'pass') vi.advanceTimersByTime(value as number);
    else if (what === 'ask') hub.ask();
    else if (what === 'quit') hub.quit();
    else if (what === 'lost') hub.lost();
    else if (what === 'info') expect(show(hub.info), at).toBe(value);
    else if (what === 'ready') expect(hub.ready, at).toBe(value);
    // These three are what there was since the last time that they were asked for.
    else if (what === 'sent') expect(sent.splice(0), at).toEqual((value as string[]).map((name) => lines[name]));
    else if (what === 'answers') expect(answers, at).toEqual(value), (answers = {});
    else if (what === 'changes') expect(changes.splice(0), at).toEqual(value);
    else throw new Error(`Unknown ${at}`);
  }
}

describe('a hub', () => {
  it.each(hubs.cases)('$name', ({ steps }) => run(steps));
});

describe('what comes down the socket', () => {
  it.each(messages)('$name', async ({ hub, messages, answers, sent }) => {
    const key: CableKey = { id: 'k1', device: 'd1', secret: 'ck_1', ...(hub === 'pishock' ? { shocker: 420 } : { shocker: 9, model: 'caixianlin' }) };
    const lines: string[] = [], said: unknown[] = [];
    let to!: CableHandlers;
    const say = (line: string) => relay.hub.heard(bytes(line + '\n'));
    const relay: Relay = new Relay(
      (line) => (lines.push(line), queueMicrotask(() => say(TOOK(line)))),
      { open: (_, handlers) => ((to = handlers), { send: (answer) => said.push(answer), close: () => {} }), takes: async () => true },
      () => {},
      () => {},
      (key, radio) => relay.use([{ ...key, ...radio }]),
    );
    relay.use([key]);
    say(hub === 'pishock' ? hubs.hears['a Next'] : hubs.hears.board);
    to.onOpen();
    to.onMessage({ type: 'clock', at: Date.now() });
    let n = 0;
    for (const message of messages) {
      to.onMessage({ ...message, ...(message.type !== 'radio' && { n: ++n }), ...('at' in message && { at: Date.now() - (message.at === 'late' ? 2000 : 0) }) });
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(said).toEqual(answers.map((answer, i) => ({ n: i + 1, ok: answer === true, ...(answer === 'late' && { why: 'late' }) })));
    expect(lines).toEqual(sent);
    relay.close();
  });
});
