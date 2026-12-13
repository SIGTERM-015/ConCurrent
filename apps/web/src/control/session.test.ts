import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoClient, type ClientMessage, type Frame } from '../api/client';
import { ControlSession } from './session';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T20:15:00Z'));
});
afterEach(() => vi.useRealTimers());

async function setup(deviceId = 'banda-ines') {
  const api = new DemoClient(10);
  const devices = await api.devices();
  const device = devices.find((d) => d.id === deviceId)!;
  const sent: ClientMessage[] = [];
  const buzzes: unknown[] = [];
  const live = api.live.bind(api);
  api.live = (id, h) => {
    const link = live(id, h);
    return { send: (m) => (sent.push(m), link.send(m)), close: () => link.close() };
  };
  const session = new ControlSession(api, device, (p) => buzzes.push(p));
  session.connect();
  await vi.advanceTimersByTimeAsync(1);
  return { api, session, sent, buzzes, device };
}

describe('control session', () => {
  it('holds at the agreed start and heartbeats every 400 ms', async () => {
    const { session, sent } = await setup();
    expect(session.press()).toBe(true);
    await vi.advanceTimersByTimeAsync(1200);
    expect(sent).toEqual([
      { type: 'hold', level: 24, mode: 'vibrate' },
      { type: 'hold', level: 24, mode: 'vibrate' },
      { type: 'hold', level: 24, mode: 'vibrate' },
      { type: 'hold', level: 24, mode: 'vibrate' },
    ]);
    expect(session.state.acknowledged).toBe(24);
  });

  it('clamps to the cap and knocks hard there for an invited member', async () => {
    const { session, sent, buzzes } = await setup();
    session.press();
    session.move(95);
    expect(session.state.level).toBe(60);
    expect(session.state.atCap).toBe(true);
    expect(sent.at(-1)).toEqual({ type: 'hold', level: 60, mode: 'vibrate' });
    expect(buzzes).toEqual([11, [22, 18, 55]]);
  });

  it('sends stop on release and the device goes to zero', async () => {
    const { session, sent } = await setup();
    session.press();
    session.move(40);
    await vi.advanceTimersByTimeAsync(50);
    expect(session.state.acknowledged).toBe(40);
    session.release();
    expect(sent.at(-1)).toEqual({ type: 'release' });
    await vi.advanceTimersByTimeAsync(50);
    expect(session.state.acknowledged).toBe(0);
    expect(session.state.level).toBe(24);
    const count = sent.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.length).toBe(count);
  });

  it('can start a hold at a chosen level, still clamped to the cap', async () => {
    const { session, sent } = await setup();
    session.press(75);
    expect(sent).toEqual([{ type: 'hold', level: 60, mode: 'vibrate' }]);
    expect(session.state.atCap).toBe(true);
  });

  it('does not hold while the link is down', async () => {
    const { api, session } = await setup();
    api.dropLink();
    expect(session.press()).toBe(false);
  });

  it('freezes on the last acknowledged level and time when the link drops', async () => {
    const { api, session, sent } = await setup();
    session.press();
    session.move(42);
    await vi.advanceTimersByTimeAsync(50);
    api.dropLink();
    expect(session.state).toEqual({
      link: 'lost',
      holding: false,
      level: 42,
      atCap: false,
      acknowledged: 42,
      ackAt: '2026-12-13T20:15:00.011Z',
      mode: 'vibrate',
      electroArmed: false,
    });
    const count = sent.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.length).toBe(count);
  });
});

describe('owner mode selection and Electro confirmation', () => {
  it('gives the owner all three modes with no cap wall, and requires deliberate Electro selection each session', async () => {
    const { session, sent } = await setup('collar-tuyo');
    expect(session.modes).toEqual(['vibrate', 'sound', 'shock']);
    expect(session.state.mode).toBe('vibrate');
    expect(session.state.electroArmed).toBe(false);

    // Selecting shock without explicit confirmation fails.
    expect(session.selectMode('shock')).toBe(false);
    expect(session.state.mode).toBe('vibrate');

    // Explicit confirmation enables Electro for this session.
    expect(session.selectMode('shock', { confirmElectro: true })).toBe(true);
    expect(session.state.mode).toBe('shock');
    expect(session.state.electroArmed).toBe(true);

    // Owner reaches 100 without hitting an invited cap wall.
    expect(session.press(100)).toBe(true);
    expect(session.state.level).toBe(100);
    expect(session.state.atCap).toBe(false);
    expect(sent.at(-1)).toEqual({ type: 'hold', level: 100, mode: 'shock' });
  });

  it('restricts an invited member to only the modes in their grant', async () => {
    const { session } = await setup('banda-ines');
    expect(session.modes).toEqual(['vibrate', 'sound']);
    expect(session.selectMode('sound')).toBe(true);
    expect(session.state.mode).toBe('sound');
    expect(session.selectMode('shock', { confirmElectro: true })).toBe(false);
    expect(session.state.mode).toBe('sound');
  });
});

describe('link loss', () => {
  it('freezes when the device stops answering heartbeats', async () => {
    const { session, sent } = await setup();
    session.press();
    await vi.advanceTimersByTimeAsync(50);
    expect(session.state.acknowledged).toBe(24);
    sent.length = 0;
    (session as unknown as { link: { send(): void } }).link.send = () => {};
    await vi.advanceTimersByTimeAsync(1400);
    expect(session.state.link).toBe('up');
    await vi.advanceTimersByTimeAsync(100);
    expect(session.state.link).toBe('lost');
    expect(session.state.holding).toBe(false);
    expect(session.state.level).toBe(24);
  });

  it('starts again from the agreed level after reconnecting', async () => {
    const { api, session } = await setup();
    session.press();
    session.move(48);
    await vi.advanceTimersByTimeAsync(50);
    api.dropLink();
    expect(session.state.level).toBe(48);
    session.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(session.state.link).toBe('up');
    expect(session.state.level).toBe(24);
    expect(session.state.holding).toBe(false);
  });
});

describe('device deadman', () => {
  it('drops to zero 1.5 s after the last heartbeat', async () => {
    const api = new DemoClient(10);
    const frames: Frame[] = [];
    const link = api.live('banda-ines', { onFrame: (f) => frames.push(f), onClose: () => {} });
    link.send({ type: 'hold', level: 50, mode: 'vibrate' });
    await vi.advanceTimersByTimeAsync(1400);
    expect(frames.at(-1)?.acknowledged).toBe(50);
    await vi.advanceTimersByTimeAsync(200);
    expect(frames.at(-1)?.acknowledged).toBe(0);
  });

  it('keeps the level while heartbeats keep coming', async () => {
    const api = new DemoClient(10);
    const frames: Frame[] = [];
    const link = api.live('banda-ines', { onFrame: (f) => frames.push(f), onClose: () => {} });
    for (let i = 0; i < 6; i++) {
      link.send({ type: 'hold', level: 50, mode: 'vibrate' });
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(frames.at(-1)?.acknowledged).toBe(50);
  });

  it('clamps a raw request above the cap', async () => {
    const api = new DemoClient(10);
    const frames: Frame[] = [];
    const link = api.live('banda-ines', { onFrame: (f) => frames.push(f), onClose: () => {} });
    link.send({ type: 'hold', level: 99, mode: 'vibrate' });
    await vi.advanceTimersByTimeAsync(20);
    expect(frames.at(-1)).toEqual({
      requested: 60,
      acknowledged: 60,
      ackAt: '2026-12-13T20:15:00.010Z',
      connected: true,
      simulated: true,
    });
  });
});
