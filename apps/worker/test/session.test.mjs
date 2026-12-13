import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceSession } from '../src/session';
import { FakeDriver } from '../src/fake-driver';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(ctx, env) {
      Object.assign(this, { ctx, env });
    }
  },
}));
const linked = { driver: null };
vi.mock('../src/connections', () => ({ connectedDriver: async () => linked.driver }));
vi.mock('../src/access', async (importOriginal) => ({
  ...(await importOriginal()),
  access: async (db) => db.permission,
}));

function fixture(kind = 'openshock', maxDuration = 8, owner = false, grantOverride = {}) {
  const grant = {
    view: true,
    vibrate: true,
    sound: false,
    shock: false,
    maxIntensity: 25,
    maxDuration,
    cooldown: 0,
    games: false,
    webhooks: false,
    ...grantOverride,
  };
  const DB = {
    permission: { spaceId: 'space', owner, kind, grant },
    prepare: () => ({ bind: () => ({ run: async () => {} }) }),
  };
  let saved;
  let attachment = {
    device: 'device',
    actor: { kind: 'member', id: 'member', expires: 30000 },
    socket: 'socket',
  };
  const ws = {
    deserializeAttachment: () => attachment,
    serializeAttachment: (value) => {
      attachment = value;
    },
    send: vi.fn(),
  };
  const storage = {
    get: async () => saved,
    transaction: (fn) =>
      fn({
        put: async (_, value) => {
          saved = structuredClone(value);
        },
        deleteAlarm: async () => {},
        setAlarm: async () => {},
      }),
  };
  const object = new DeviceSession(
    { blockConcurrencyWhile: (fn) => fn(), getWebSockets: () => [ws], storage },
    { DB },
  );
  const send = vi.spyOn(FakeDriver.prototype, 'send');
  const stop = vi.spyOn(FakeDriver.prototype, 'stop');
  return {
    send,
    stop,
    hold: (mode = 'vibrate') =>
      object.webSocketMessage(ws, JSON.stringify({ type: 'hold', level: 50, mode })),
    release: () => object.webSocketMessage(ws, '{"type":"release"}'),
    alarm: async (at) => {
      vi.setSystemTime(at);
      await object.alarm();
    },
  };
}

beforeEach(() => {
  linked.driver = null;
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('renews a simulated hold and discards queued renewals after release', async () => {
  const f = fixture();
  await f.hold();
  vi.setSystemTime(200);
  await f.hold();
  await f.alarm(400);
  await f.release();
  await f.alarm(800);
  expect(f.send.mock.calls).toEqual([
    [{ mode: 'vibrate', intensity: 25, durationMs: 400 }],
    [{ mode: 'vibrate', intensity: 25, durationMs: 400 }],
  ]);
  expect(f.stop).toHaveBeenCalledTimes(1);
});

it('limits the whole hold to the grant duration across heartbeats', async () => {
  const f = fixture('openshock', 0.75);
  await f.hold();
  vi.setSystemTime(300);
  await f.hold();
  await f.alarm(400);
  await f.alarm(750);
  await f.hold();
  expect(f.send.mock.calls).toEqual([
    [{ mode: 'vibrate', intensity: 25, durationMs: 400 }],
    [{ mode: 'vibrate', intensity: 25, durationMs: 350 }],
  ]);
  expect(f.stop).toHaveBeenCalledTimes(1);
});

it('uses one-second simulated PiShock slices and never renews after heartbeat loss', async () => {
  const f = fixture('pishock');
  await f.hold();
  vi.setSystemTime(600);
  await f.hold();
  await f.alarm(1000);
  await f.alarm(2100);
  expect(f.send.mock.calls).toEqual([
    [{ mode: 'vibrate', intensity: 25, durationMs: 1000 }],
    [{ mode: 'vibrate', intensity: 25, durationMs: 1000 }],
  ]);
  expect(f.stop).toHaveBeenCalledTimes(1);
});

it('attempts stop after a failed send and again on explicit release', async () => {
  const f = fixture();
  f.send.mockResolvedValueOnce({ ok: false, error: 'unavailable' });
  await f.hold();
  await f.release();
  await f.alarm(400);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.stop).toHaveBeenCalledTimes(2);
});

it('sends an owner shock hold to the real device in renewed one-second slices and stops on release', async () => {
  const calls = [];
  linked.driver = {
    kind: 'pishock',
    send: async (cmd) => (calls.push(['send', cmd]), { ok: true }),
    stop: async () => (calls.push(['stop']), { ok: true }),
    status: async () => ({ online: true }),
  };
  const f = fixture('pishock', 8, true, { shock: true, maxIntensity: 100, maxDuration: 86_400 });
  await f.hold('shock');
  vi.setSystemTime(600);
  await f.hold('shock');
  await f.alarm(1000);
  await f.release();
  await f.alarm(2000);
  expect(calls).toEqual([
    ['send', { mode: 'shock', intensity: 50, durationMs: 1000 }],
    ['send', { mode: 'shock', intensity: 50, durationMs: 1000 }],
    ['stop'],
  ]);
});

it('never sends a real-device shock to a member whose grant forbids it', async () => {
  const calls = [];
  linked.driver = {
    kind: 'pishock',
    send: async (cmd) => (calls.push(cmd), { ok: true }),
    stop: async () => ({ ok: true }),
    status: async () => ({ online: true }),
  };
  const f = fixture('pishock');
  await f.hold('shock');
  expect(calls).toEqual([]);
});
