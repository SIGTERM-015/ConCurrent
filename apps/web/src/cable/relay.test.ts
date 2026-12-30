import type { CableAnswer, CableClockQuestion } from '@concurrent/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CableKey } from './keys';
import { Relay, type CableHandlers } from './relay';

const START = new Date('2026-12-28T20:15:00Z').getTime();
const collar: CableKey = { id: 'k1', device: 'd1', secret: 'ck_1', shocker: 420 };
const band: CableKey = { id: 'k2', device: 'd2', secret: 'ck_2', shocker: 421 };

/** The end of the server of each socket that was opened. */
class Socket {
  readonly said: Array<CableAnswer | CableClockQuestion> = [];
  closed = false;
  constructor(readonly device: string, private readonly to: CableHandlers) {}
  open() {
    this.to.onOpen();
    if (behind !== null) this.say({ type: 'clock', at: Date.now() - behind });
  }
  say = (message: unknown) => this.to.onMessage(message);
  close = (code = 1006) => this.to.onClose(code);
}
let sent: string[], sockets: Socket[], ended: string[], called: unknown[], behind: number | null, refused: string[], reachable: boolean, relay: Relay;
/** The hub takes every order at once, as long as this says so. */
let takes: boolean;
beforeEach(() => {
  vi.useFakeTimers({ now: START });
  [sent, sockets, ended, called, behind, refused, reachable, takes] = [[], [], [], [], 0, [], true, true];
  relay = new Relay(
    (line) => {
      sent.push(line);
      if (takes) queueMicrotask(() => say(line.startsWith('$') ? '$SYS$|Success|Command sent' : 'Received JSON: ' + line));
    },
    {
      open: ({ device }, handlers) => {
        const socket = new Socket(device, handlers);
        sockets.push(socket);
        queueMicrotask(() => (reachable && !refused.includes(device) ? socket.open() : socket.close()));
        return { send: (answer) => socket.said.push(answer), close: () => (socket.closed = true) };
      },
      takes: async ({ device }) => !refused.includes(device),
    },
    () => {},
    ({ id }) => (ended.push(id), relay.use([collar, band].filter((key) => !ended.includes(key.id)))),
    ({ id }, radio) => (called.push([id, radio]), relay.use([collar, band].map((key) => (key.id === id ? { ...key, ...radio } : key)))),
  );
});
afterEach(() => {
  relay.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const say = (line: string) => relay.hub.heard(new TextEncoder().encode(line + '\n'));
const plug = (shockers = [420, 421], connected = true) => say('TERMINALINFO: ' + JSON.stringify({ type: 3, connected, shockers: shockers.map((id) => ({ id, paused: false })), networks: [{ password: 'hunter2' }] }));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const vibrate = (id: number, level: number) => `{"cmd":"operate","value":{"id":${id},"op":"vibrate","duration":1000,"intensity":${level}}}`;
const end = (id: number) => `{"cmd":"operate","value":{"id":${id},"op":"end","duration":0}}`;
const pulse = (n: number, intensity: number, at = Date.now()) => ({ type: 'pulse', n, mode: 'vibrate', intensity, ms: 1000, at });
async function connected(...keys: CableKey[]) {
  relay.use(keys);
  plug();
  await pass(0);
  expect(relay.connected).toBe(true);
  return sockets.at(-1)!;
}

it('has a socket only while the hub is ready, and only for the shockers that it has', async () => {
  relay.use([collar, band]);
  await pass(3000);
  // It says what it has long before its radio is on.
  plug([420], false);
  await pass(3000);
  expect(sockets).toEqual([]);
  expect(relay.these).toEqual([collar]);
  say('Transmitter task going sleepy sleep');
  await pass(0);
  expect(sockets.map((s) => s.device)).toEqual(['d1']);
  expect(relay.connected).toBe(true);
  say('rst:0x1 (POWERON_RESET)');
  expect(sockets[0]!.closed).toBe(true);
  expect(relay.connected).toBe(false);
  plug();
  await pass(0);
  expect(sockets.map((s) => s.device)).toEqual(['d1', 'd1', 'd2']);
});

it('passes an order on to its shocker, and says that the hub took it', async () => {
  const socket = await connected(collar, band);
  socket.say(pulse(1, 30));
  socket.say({ type: 'stop', n: 2 });
  await pass(0);
  expect(sent).toEqual([vibrate(421, 30), end(421)]);
  expect(socket.said).toEqual([{ n: 1, ok: true }, { n: 2, ok: true }]);
  expect(sockets[0]!.said).toEqual([]);
});

it('speaks OpenShock with the number and the model of the shocker, and only to a hub that has it', async () => {
  const shock: CableKey = { id: 'k3', device: 'd3', secret: 'ck_3', shocker: 12345, model: 'caixianlin' };
  relay.use([collar, shock]);
  say('  Board:    Pishock-2023');
  await pass(0);
  expect(sockets.map((s) => s.device)).toEqual(['d3']);
  sockets[0]!.say(pulse(1, 30));
  sockets[0]!.say({ type: 'stop', n: 2 });
  await pass(0);
  expect(sent).toEqual([
    '$rftransmit {"model":"caixianlin","id":12345,"type":"vibrate","intensity":30,"durationMs":1000}',
    '$rftransmit {"model":"caixianlin","id":12345,"type":"stop","intensity":0,"durationMs":300}',
  ]);
  expect(sockets[0]!.said).toEqual([{ n: 1, ok: true }, { n: 2, ok: true }]);
});

it('calls the shocker as the server says from the next order on, over the same socket', async () => {
  relay.use([{ ...collar, shocker: 12345, model: 'caixianlin' }]);
  say('  Board:    Pishock-2023');
  await pass(0);
  const socket = sockets.at(-1)!;
  socket.say({ type: 'radio', shocker: 40123, model: 'petrainer998dr' });
  socket.say(pulse(1, 30));
  await pass(0);
  expect(called).toEqual([['k1', { shocker: 40123, model: 'petrainer998dr' }]]);
  expect(sent.at(-1)).toBe('$rftransmit {"model":"petrainer998dr","id":40123,"type":"vibrate","intensity":30,"durationMs":1000}');
  // What it cannot send is no name.
  socket.say({ type: 'radio', shocker: 70000, model: 'petrainer998dr' });
  expect(called).toHaveLength(1);
  expect(sockets).toHaveLength(1);
  expect(socket.said).toEqual([{ n: 1, ok: true }]);
});

it('refuses what is not in the contract, and does without what a newer server adds', async () => {
  const socket = await connected(collar);
  for (const [n, change] of [{ ms: 1001 }, { intensity: 101 }, { mode: 'burn' }, { type: 'play' }].entries()) socket.say({ ...pulse(n, 30), ...change });
  socket.say({ type: 'access' });
  socket.say('nothing');
  await pass(0);
  expect(socket.said).toEqual([0, 1, 2, 3].map((n) => ({ n, ok: false })));
  expect(sent).toEqual([]);
  socket.say({ ...pulse(5, 30), colour: 'red' });
  await pass(0);
  expect(socket.said.at(-1)).toEqual({ n: 5, ok: true });
});

it('drops a pulse that the network held back, whatever the clock of the server says', async () => {
  behind = 3_600_000;
  const socket = await connected(collar);
  const now = () => Date.now() - 3_600_000;
  socket.say(pulse(1, 21, now()));
  await pass(0);
  socket.say(pulse(2, 22, now() - 1000));
  await pass(0);
  socket.say(pulse(3, 23, now() - 2500));
  await pass(0);
  expect(socket.said).toEqual([{ n: 1, ok: true }, { n: 2, ok: true }, { n: 3, ok: false, why: 'late' }]);
  expect(sent).toEqual([vibrate(420, 21), vibrate(420, 22)]);
});

it('the first pulse on a socket can be too late as well', async () => {
  const socket = await connected(collar);
  const ordered = Date.now();
  await pass(12_000);
  socket.say(pulse(1, 30, ordered));
  expect(socket.said).toEqual([{ n: 1, ok: false, why: 'late' }]);
  expect(sent).toEqual([]);
});

it('a socket that took long to open asks for the clock again, and goes on when that comes at once', async () => {
  behind = null;
  const socket = await connected(collar);
  const at = Date.now();
  await pass(1700);
  socket.say({ type: 'clock', at });
  socket.say(pulse(1, 30));
  expect(socket.said).toEqual([{ type: 'clock' }, { n: 1, ok: false, why: 'late' }]);
  await pass(300);
  socket.say({ type: 'clock', at: Date.now() });
  socket.say(pulse(2, 40));
  await pass(0);
  // One that waited in the network meanwhile is still too late.
  socket.say(pulse(3, 50, at));
  await pass(0);
  expect(socket.said.slice(2)).toEqual([{ n: 2, ok: true }, { n: 3, ok: false, why: 'late' }]);
  expect(sent).toEqual([vibrate(420, 40)]);
  expect(sockets).toHaveLength(1);
});

it('takes no pulse before the server says its clock, and opens another socket when that is late twice', async () => {
  behind = null;
  const first = await connected(collar);
  first.say(pulse(1, 30));
  expect(first.said).toEqual([{ n: 1, ok: false, why: 'late' }]);
  let at = Date.now();
  await pass(2000);
  first.say({ type: 'clock', at });
  expect(first.closed).toBe(false);
  at = Date.now();
  await pass(2000);
  behind = 0;
  first.say({ type: 'clock', at });
  expect(first.closed).toBe(true);
  await pass(500);
  expect(sockets).toHaveLength(2);
  sockets[1]!.say(pulse(1, 40));
  await pass(0);
  expect(sent.at(-1)).toBe(vibrate(420, 40));
});

it('after the computer slept, nothing from before is taken, and another socket opens', async () => {
  const first = await connected(collar);
  const ordered = Date.now();
  // The clock that counts stands still meanwhile, and the one on the wall does not.
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + 600_000);
  first.say(pulse(1, 30, ordered));
  await pass(0);
  expect(first.closed).toBe(true);
  expect(sent).not.toContain(vibrate(420, 30));
  sockets[1]!.say(pulse(1, 40));
  await pass(0);
  expect(sent.at(-1)).toBe(vibrate(420, 40));
});

it('stops the shocker when its socket goes, and opens another', async () => {
  const [first, other] = (await connected(collar, band), sockets) as [Socket, Socket];
  first.say(pulse(1, 30));
  await pass(0);
  first.close(1011);
  expect(sent).toEqual([vibrate(420, 30), end(420)]);
  await pass(500);
  expect(sockets.map((s) => s.device)).toEqual(['d1', 'd2', 'd1']);
  expect(other.closed).toBe(false);
});

it('waits longer after each try, up to ten seconds, and not at all when the network is back', async () => {
  reachable = false;
  relay.use([collar]);
  plug();
  await pass(60_000);
  // At 0, 0.5, 1.5, 3.5, 7.5, 15.5, and then every ten.
  expect(sockets).toHaveLength(10);
  expect(ended).toEqual([]);
  reachable = true;
  relay.online();
  await pass(0);
  expect(relay.connected).toBe(true);
});

it('opens the sockets again on another network, and stops what was on', async () => {
  const first = await connected(collar);
  first.say(pulse(1, 30));
  await pass(0);
  relay.online();
  await pass(0);
  expect(sockets).toHaveLength(2);
  expect(first.closed).toBe(true);
  expect(sent).toEqual([vibrate(420, 30), end(420)]);
  // What the old one still says counts for nothing.
  first.say(pulse(2, 31));
  first.close(4403);
  await pass(0);
  expect(sent).toHaveLength(2);
  expect(ended).toEqual([]);
});

it('goes on when the server closes its last socket because this one opened', async () => {
  const first = await connected(collar);
  relay.online();
  await pass(0);
  const second = sockets[1]!;
  first.close(1000);
  second.say(pulse(1, 30));
  await pass(20_000);
  expect(second.said).toEqual([{ n: 1, ok: true }]);
  expect(sockets).toHaveLength(2);
  expect(relay.connected).toBe(true);
});

it('ends for one device when its key was taken back, and goes on for the others', async () => {
  await connected(collar, band);
  sockets[0]!.say(pulse(1, 30));
  await pass(0);
  sockets[0]!.close(4403);
  expect(ended).toEqual(['k1']);
  expect(sent.at(-1)).toBe(end(420));
  await pass(15_000);
  expect(sockets).toHaveLength(2);
  expect(relay.connected).toBe(true);
});

it('ends too when the server does not know the key, which a browser does not say', async () => {
  refused = ['d1'];
  relay.use([collar, band]);
  plug();
  await pass(15_000);
  expect(ended).toEqual(['k1']);
  expect(sockets.filter((s) => s.device === 'd1')).toHaveLength(1);
});

it('stops everything without waiting when the page closes', async () => {
  await connected(collar, band);
  sockets[0]!.say(pulse(1, 30));
  await pass(0);
  takes = false;
  sockets[1]!.say(pulse(1, 40));
  relay.close();
  expect(sent.slice(2).sort()).toEqual([end(420), end(421)]);
  expect(sockets.every((s) => s.closed)).toBe(true);
});

it('compares the clocks again on another socket after an hour without an order', async () => {
  const first = await connected(collar);
  await pass(50 * 60_000);
  first.say(pulse(1, 30));
  await pass(50 * 60_000);
  expect(sockets).toHaveLength(1);
  await pass(11 * 60_000);
  expect(sockets).toHaveLength(2);
  expect(first.closed).toBe(true);
  expect(relay.connected).toBe(true);
});
