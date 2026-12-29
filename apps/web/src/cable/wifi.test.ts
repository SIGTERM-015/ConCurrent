import type { ConnectionView } from '@concurrent/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type ApiClient } from '../api/client';
import { explain } from '../api/errors';
import { Hub, type Asked } from './hub';
import { WifiRun, type OwnHub } from './wifi';

const SECRET = 'ch_secret', PASSWORD = 'contraseña "1"';
const HAS: Record<Asked, string> = { RmtPin: '15', KeepAlive: 'false', EStopEnabled: 'true', EStopPin: '13', Hostname: 'OpenShock', 'WiFiInfo|Connected': 'true' };
const ASKED: Record<string, Asked> = { '$rftxpin': 'RmtPin', '$keepalive': 'KeepAlive', '$estop enabled': 'EStopEnabled', '$estop pin': 'EStopPin', '$hostname': 'Hostname', '$sysinfo': 'WiFiInfo|Connected' };

let told: string[], has: Partial<Record<Asked, string>>, takes: boolean, online: boolean, firmware: string | null, made: Array<ConnectionView & { spaceId: string }>, calls: string[], hub: Hub;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('location', { host: 'shock.example' });
  [told, has, takes, online, firmware, made, calls] = [[], { ...HAS }, true, true, null, [], []];
  const say = (line: string) => hub.heard(new TextEncoder().encode(line + '\n'));
  const answer = (line: string) => {
    const what = ASKED[line];
    if (what && has[what] !== undefined) return say(`$SYS$|Response|${what}|${has[what]}`);
    if (!line.startsWith('$jsonconfig ')) return;
    told.push(line);
    say(takes ? '$SYS$|Success|Saved config, restarting...' : '$SYS$|Error|Failed to save config');
    say('    Board:  Pishock-2023');
  };
  hub = new Hub((line) => queueMicrotask(() => answer(line)), () => {});
  say('    Board:  Pishock-2023');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const view = (id: string, label: string): ConnectionView => ({ id, kind: 'openshock', label, server: null, hub: true, createdAt: '2026-12-29T20:00:00.000Z', deviceIds: [] });
const api = {
  me: async () => ({ actor: { kind: 'member', id: 'ada', expires: 0 }, spaces: [{ id: 's1', name: 'Casa', ownerId: 'ada' }], warn: null }),
  connections: async () => made,
  devices: async () => [],
  makeHub: async (spaceId: string, id: string, name: string) => {
    calls.push(`make ${name}`);
    if (!made.some((one) => one.id === id)) made.push({ ...view(id, name), spaceId });
    return { ...view(id, name), secret: SECRET };
  },
  hubView: async (_: string, id: string) => {
    if (!made.some((one) => one.id === id)) throw new ApiError(404, 'not_found');
    return { online, firmware };
  },
  deleteConnection: async (_: string, id: string) => {
    calls.push('delete');
    made = made.filter((one) => one.id !== id);
  },
} as unknown as ApiClient;
const start = (known: OwnHub | null = null) => new WifiRun(api, { talk: hub, hold: (work) => work() }, known);
const network = { ssid: 'Casa ñ', password: PASSWORD };
/** What it says, after a minute and more. */
async function join(run: WifiRun) {
  const said = run.join('Next', network).then((one) => one?.label ?? 'left', explain);
  await vi.advanceTimersByTimeAsync(75_000);
  return said;
}

it('tells the hub one line of plain letters, with what it had, the network and this server', async () => {
  expect(await join(start())).toBe('Next');
  expect(told).toEqual([
    '$jsonconfig {"rf":{"txPin":15,"keepAliveEnabled":false},"estop":{"enabled":true,"gpioPin":13},"wifi":{"hostname":"OpenShock","credentials":[{"id":1,"ssid":"Casa \\u00f1","password":"contrase\\u00f1a \\"1\\""}]},"backend":{"domain":"shock.example","authToken":"ch_secret"}}',
  ]);
});

it('gives each hub another name', async () => {
  made = [{ ...view('h1', 'Next'), spaceId: 's1' }, { ...view('a1', 'Next 2'), hub: false, spaceId: 's1' }];
  expect(await join(start())).toBe('Next 2');
});

it('makes nothing for a hub that does not say what it has, which would lose it', async () => {
  delete has.EStopPin;
  expect(await join(start())).toBe('El hub no responde.');
  expect([told, calls]).toEqual([[], []]);
});

it('goes on with the same hub after a try that failed, and takes it back when it never got its settings', async () => {
  const run = start();
  takes = online = false;
  const said = [await join(run), await join(run)];
  expect(said).toEqual(['El hub no ha guardado la red.', 'El hub no ha guardado la red.']);
  expect([made.length, calls]).toEqual([1, ['make Next', 'make Next']]);
  await run.undo();
  expect(made).toEqual([]);
});

it('keeps a hub that the server has seen, although nobody heard that it took its settings', async () => {
  const run = start();
  takes = false;
  await join(run);
  await run.undo();
  expect([made.length, calls]).toEqual([1, ['make Next']]);
});

it.each([
  ['false', 'El hub no entra en la red. Comprueba el nombre y la contraseña.'],
  ['true', 'El hub tiene Wi-Fi, pero no llega al servidor.'],
  [undefined, 'El hub no responde.'],
])('says why a hub does not come, whose Wi-Fi is %s, and leaves it there', async (joined, why) => {
  online = false;
  if (joined === undefined) delete has['WiFiInfo|Connected'];
  else has['WiFiInfo|Connected'] = joined;
  const run = start();
  expect(await join(run)).toBe(why);
  await run.undo();
  expect([made.length, calls]).toEqual([1, ['make Next']]);
});

it('a hub that was there and gets another network keeps its name, and nobody deletes it', async () => {
  made = [{ ...view('h1', 'Salón'), spaceId: 's1' }];
  takes = false;
  const run = start({ spaceId: 's1', id: 'h1', label: 'Salón' });
  expect(await join(run)).toBe('El hub no ha guardado la red.');
  await run.undo();
  expect([made.length, calls]).toEqual([1, ['make Salón']]);
});

it.each([
  ['a new hub is not made', null, []],
  ['a hub that was there is not cut off', { spaceId: 's1', id: 'h1', label: 'Salón' }, []],
])('when somebody leaves before it is told, %s', async (_, known, expected) => {
  const run = start(known);
  const joining = run.join('Next', network);
  const over = run.undo();
  await vi.advanceTimersByTimeAsync(5000);
  expect([await joining, await over, told, calls]).toEqual([null, false, [], expected]);
});

it('stops waiting for a hub that somebody removed meanwhile', async () => {
  online = false;
  const joining = start().join('Next', network).catch(explain);
  await vi.advanceTimersByTimeAsync(3000);
  made = [];
  await vi.advanceTimersByTimeAsync(3000);
  expect(await joining).toBe('Ya no existe. Recarga la página.');
});
