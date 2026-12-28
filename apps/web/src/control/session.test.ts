import type { Grant, LiveMessage, StateFrame } from '@concurrent/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, toDevice, type ApiClient, type LiveHandlers } from '../api/client';
import { ControlSession, PLAYING } from './session';

const START = new Date('2026-12-13T20:15:00Z').getTime();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

const quiet: StateFrame = {
  type: 'state',
  simulated: false,
  mode: null,
  requestedLevel: 0,
  acknowledgedLevel: 0,
  lastAckAt: null,
  stopUnconfirmed: false,
  busy: false,
  warning: false,
};
const grant: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 60,
  maxDuration: 15,
  cooldown: 0,
  games: true,
  webhooks: false,
};

/** A Worker that answers every message at once with what was asked, until told otherwise. */
function setup({ owner = false, warn = undefined as number | undefined, id = 'd1' } = {}) {
  const sent: LiveMessage[] = [];
  const at: number[] = [];
  const links: LiveHandlers[] = [];
  const stops: Array<{ resolve: (f: StateFrame) => void; reject: (e: Error) => void }> = [];
  const world = { answering: true, stops, sent, at, links };
  const api = {
    live(_: string, handlers: LiveHandlers) {
      links.push(handlers);
      return {
        send(message: LiveMessage) {
          sent.push(message);
          at.push(Date.now() - START);
          if (!world.answering) return true;
          const level = message.type === 'hold' ? message.level : 0;
          handlers.onFrame({ ...quiet, mode: message.type === 'hold' && level > 0 ? message.mode : null, requestedLevel: level, acknowledgedLevel: level, lastAckAt: Date.now() });
          return true;
        },
        close() {},
      };
    },
    stop: () => new Promise<StateFrame>((resolve, reject) => stops.push({ resolve, reject })),
    device: async () => device,
  } as unknown as ApiClient;
  const device = toDevice({
    id,
    name: 'Collar',
    spaceId: 's1',
    kind: 'pishock',
    owner,
    ownerName: 'Inés',
    linked: true,
    cable: false,
    shocker: null,
    worn: true,
    warn: null,
    told: false,
    takes: null,
    paused: false,
    pausedUntil: null,
    online: null,
    lastUse: null,
    grant: { ...grant, ...(warn !== undefined && { warn }) },
  });
  const changed = vi.fn();
  const session = new ControlSession(api, device, () => {}, changed);
  session.connect();
  links[0]!.onFrame(quiet);
  return { ...world, world, session, changed };
}
const levels = (sent: LiveMessage[]) => sent.map((m) => (m.type === 'hold' ? m.level : m.type));

describe('holding', () => {
  it('starts at the agreed level and repeats it every 400 ms', () => {
    const { session, at, sent } = setup();
    expect(session.press(1)).toBe(true);
    vi.advanceTimersByTime(1200);
    expect(at).toEqual([0, 400, 800, 1200]);
    expect(sent[0]).toEqual({ type: 'hold', level: 20, mode: 'vibrate' });
  });

  it('sends at most ten levels a second, always ending on the last one', () => {
    const { session, sent } = setup({ owner: true });
    session.press(1);
    for (let i = 1; i <= 70; i++) {
      vi.advanceTimersByTime(14);
      session.move(20 + i);
    }
    const during = sent.length;
    expect(during).toBeLessThanOrEqual(11);
    vi.advanceTimersByTime(100);
    expect(sent.at(-1)).toEqual({ type: 'hold', level: 90, mode: 'vibrate' });
  });

  it('releases at once and sends nothing after it, even with a level waiting', () => {
    const { session, sent, at } = setup({ owner: true });
    session.press(1);
    vi.advanceTimersByTime(10);
    session.move(50);
    vi.advanceTimersByTime(10);
    session.release(1);
    expect(levels(sent)).toEqual([20, 'release']);
    expect(at).toEqual([0, 20]);
    vi.advanceTimersByTime(3000);
    expect(levels(sent)).toEqual([20, 'release']);
  });

  it('has one grip: a second finger can neither hold nor release', () => {
    const { session, sent } = setup();
    expect(session.press(1)).toBe(true);
    expect(session.press(2)).toBe(false);
    session.release(2);
    expect(session.state.holding).toBe(true);
    session.release(1);
    expect(levels(sent)).toEqual([20, 'release']);
    expect(session.press(2)).toBe(true);
  });

  it('never goes above the cap', () => {
    const { session, sent } = setup();
    session.press(1);
    vi.advanceTimersByTime(100);
    session.move(95);
    expect(session.state).toMatchObject({ level: 60, atCap: true });
    expect(levels(sent)).toEqual([20, 60]);
  });
});

describe('playing by itself', () => {
  it('follows a rhythm, rests at 0 without letting go, and stops on Parar', () => {
    const { session, sent } = setup({ owner: true });
    session.play(PLAYING, (ms) => (ms % 1000 < 500 ? 40 : 0));
    vi.advanceTimersByTime(1100);
    const rhythm = levels(sent);
    expect(rhythm.filter((l, i) => l !== rhythm[i - 1])).toEqual([40, 0, 40]);
    expect(session.state.holding).toBe(true);
    void session.stop();
    vi.advanceTimersByTime(3000);
    expect(levels(sent).slice(rhythm.length)).toEqual(['release']);
  });

  it('lets go by itself after the time of a tap', () => {
    const { session, sent, at } = setup({ owner: true });
    session.play(PLAYING, () => 35, 300);
    vi.advanceTimersByTime(2000);
    expect(levels(sent)).toEqual([35, 'release']);
    expect(at).toEqual([0, 300]);
  });

  it('goes on when a finger lifts, and never passes the cap', () => {
    const { session, sent } = setup();
    session.play(PLAYING, () => 90);
    session.release(7);
    vi.advanceTimersByTime(400);
    expect(levels(sent)).toEqual([60, 60]);
    session.release(PLAYING);
    expect(levels(sent).at(-1)).toBe('release');
  });

  it('ends with the link', () => {
    const { session, sent, links } = setup();
    session.play(PLAYING, (ms) => (ms / 50) % 60);
    links[0]!.onClose(1006);
    const count = sent.length;
    vi.advanceTimersByTime(5000);
    expect(session.state.holding).toBe(false);
    expect(sent).toHaveLength(count);
  });
});

describe('with a vibration before the shock', () => {
  const warned: StateFrame = { ...quiet, mode: 'shock', warning: true };
  const shocked: StateFrame = { ...quiet, mode: 'shock', requestedLevel: 20, acknowledgedLevel: 20 };

  it('asks for what this person chose, and only for a shock', () => {
    const { session, sent } = setup({ owner: true });
    session.warn = 600;
    session.press(1);
    session.release(1);
    session.selectMode('shock');
    session.press(1);
    expect(sent.filter((m) => m.type === 'hold')).toEqual([
      { type: 'hold', level: 20, mode: 'vibrate' },
      { type: 'hold', level: 20, mode: 'shock', warn: 600 },
    ]);
  });

  it('a tap ends when the Worker says, because only it knows if there was one', () => {
    const { session, sent, links, world } = setup({ warn: 0 });
    world.answering = false;
    session.selectMode('shock');
    session.play(PLAYING, () => 20, 300);
    expect(sent[0]).toEqual({ type: 'hold', level: 20, mode: 'shock', forMs: 300 });
    links[0]!.onFrame(warned);
    vi.advanceTimersByTime(1000);
    expect(session.state).toMatchObject({ holding: true, warning: true });
    links[0]!.onFrame(shocked);
    vi.advanceTimersByTime(300);
    links[0]!.onFrame(quiet);
    expect(session.state).toMatchObject({ holding: false, warning: false, notice: null });
    expect(levels(sent).at(-1)).toBe('release');
  });

  it('a tap that the Worker never ends still ends', () => {
    const { session } = setup({ warn: 0 });
    session.selectMode('shock');
    session.play(PLAYING, () => 20, 300);
    vi.advanceTimersByTime(5299);
    expect(session.state.holding).toBe(true);
    vi.advanceTimersByTime(1);
    expect(session.state).toMatchObject({ holding: false, link: 'up' });
  });

  it('taking over from someone does not take the end of theirs for the end of the tap', () => {
    const { session, links, world } = setup({ owner: true });
    world.answering = false;
    session.warn = 0;
    session.selectMode('shock');
    links[0]!.onFrame({ ...shocked, busy: true });
    session.play(PLAYING, () => 20, 300);
    links[0]!.onFrame({ ...shocked, busy: true });
    links[0]!.onFrame(quiet);
    expect(session.state.holding).toBe(true);
    links[0]!.onFrame(warned);
    links[0]!.onFrame(quiet);
    expect(session.state.holding).toBe(false);
  });

  it('a tap on several devices waits for the one that has it, and the rest end on time', () => {
    const lead = setup();
    const other = setup({ warn: 0, id: 'd2' });
    lead.session.lead([other.session]);
    lead.session.selectMode('shock');
    lead.session.play(PLAYING, () => 20, 300);
    other.links[0]!.onFrame(warned);
    vi.advanceTimersByTime(300);
    expect(levels(lead.sent)).toEqual([20, 'release']);
    vi.advanceTimersByTime(2000);
    // Quiet since then, which is not a lost link.
    expect(lead.session.state).toMatchObject({ holding: true, link: 'up' });
    other.links[0]!.onFrame(shocked);
    other.links[0]!.onFrame(quiet);
    expect(other.session.state.holding).toBe(false);
    expect(lead.session.state.holding).toBe(false);
  });
});

describe('the level on screen is the level sent', () => {
  it('starts Electro at the agreed level, whatever was chosen for another mode', () => {
    const { session, sent } = setup({ owner: true });
    session.step(60);
    expect(session.state.level).toBe(80);
    expect(session.selectMode('shock')).toBe(true);
    expect(session.state.level).toBe(20);
    session.press(1);
    expect(sent).toEqual([{ type: 'hold', level: 20, mode: 'shock' }]);
  });

  it('holds at the level chosen with − and +, and goes back to it after a drag', () => {
    const { session, sent } = setup({ owner: true });
    session.step(7);
    session.press(1);
    vi.advanceTimersByTime(100);
    session.move(60);
    session.release(1);
    expect(levels(sent)).toEqual([27, 60, 'release']);
    expect(session.state.level).toBe(27);
  });
});

describe('choosing the level', () => {
  it('stops at the limit and at zero, by steps or at once', () => {
    const { session } = setup();
    const { cap } = session.device;
    session.aim(cap + 30);
    expect(session.state.level).toBe(cap);
    session.step(1);
    expect(session.state.level).toBe(cap);
    session.aim(0);
    session.step(-1);
    expect(session.state.level).toBe(0);
  });

  it('moves a hold that is on, which goes on from there', () => {
    const { session, sent } = setup({ owner: true });
    session.press(1);
    vi.advanceTimersByTime(100);
    session.aim(45);
    session.release(1);
    expect(levels(sent)).toEqual([20, 45, 'release']);
    expect(session.state.level).toBe(45);
  });

  it('moves a tap that is playing, and the tap keeps the new level', () => {
    const { session } = setup({ owner: true });
    session.play('play', () => session.state.level, 2000);
    session.aim(35);
    vi.advanceTimersByTime(1000);
    expect(session.state).toMatchObject({ holding: true, level: 35 });
    vi.advanceTimersByTime(1000);
    expect(session.state).toMatchObject({ holding: false, level: 35 });
  });
});

describe('when the Worker ends a hold', () => {
  it('lifts, says why, and holds again only on a new touch', () => {
    const { session, sent, links } = setup();
    session.press(1);
    links[0]!.onFrame({ type: 'error', error: 'busy' });
    links[0]!.onFrame({ type: 'error', error: 'release_required' });
    expect(session.state).toMatchObject({ holding: false, busy: true });
    vi.advanceTimersByTime(1000);
    expect(levels(sent)).toEqual([20, 'release']);
    // Not while the other person goes on.
    expect(session.press(1)).toBe(session.device.owner);
    session.release();
    links[0]!.onFrame(quiet);
    expect(session.state.busy).toBe(false);
    expect(session.press(1)).toBe(true);
  });

  it('needs a new touch after a server failure or a relink', () => {
    for (const [error, notice] of [
      ['state_unavailable', 'El servidor no ha podido comprobar el estado y se ha parado. Toca otra vez.'],
      ['cancelled', 'La conexión del aparato ha cambiado. Toca otra vez.'],
    ] as const) {
      const { session, sent, links } = setup();
      session.press(1);
      links[0]!.onFrame({ type: 'error', error });
      expect(session.state).toMatchObject({ holding: false, notice });
      vi.advanceTimersByTime(2000);
      expect(levels(sent)).toEqual([20, 'release']);
    }
  });

  it('ends once when the phone of a cable is lost, and says why although that comes late', () => {
    const { session, sent, links } = setup();
    session.press(1);
    links[0]!.onFrame({ type: 'error', error: 'release_required' });
    vi.advanceTimersByTime(500);
    links[0]!.onFrame({ type: 'error', error: 'send_failed', detail: 'The cable phone is not connected' });
    links[0]!.onFrame({ type: 'error', error: 'release_required' });
    expect(session.state).toMatchObject({ holding: false, notice: 'El móvil del cable no está conectado.' });
    vi.advanceTimersByTime(2000);
    expect(levels(sent)).toEqual([20, 'release']);
    session.forget();
    expect(session.state.notice).toBe(null);
  });

  it('shows the reason of the provider', () => {
    const { session, links } = setup();
    session.press(1);
    links[0]!.onFrame({ type: 'error', error: 'send_failed', detail: 'PiShock hub needs V3 firmware (HTTP 406)' });
    expect(session.state.notice).toBe('El hub necesita el firmware V3. Actualízalo en PiShock.');
  });
});

describe('losing the link', () => {
  it('ends the hold, freezes the last confirmed level, stops over HTTP and comes back empty-handed', () => {
    const { session, sent, links, stops } = setup();
    session.press(1);
    vi.advanceTimersByTime(100);
    session.move(42);
    links[0]!.onClose(1006);
    expect(session.state).toMatchObject({ link: 'lost', holding: false, level: 42, acknowledged: 42 });
    expect(stops).toHaveLength(1);
    vi.advanceTimersByTime(250);
    expect(links).toHaveLength(2);
    links[1]!.onFrame(quiet);
    expect(session.state).toMatchObject({ link: 'up', holding: false, level: 20 });
    vi.advanceTimersByTime(5000);
    expect(levels(sent)).toEqual([20, 42]);
  });

  it('notices silence during a hold after 1.5 s', () => {
    const { session, world } = setup();
    world.answering = false;
    session.press(1);
    vi.advanceTimersByTime(1499);
    expect(session.state.link).toBe('up');
    vi.advanceTimersByTime(1);
    expect(session.state).toMatchObject({ link: 'lost', holding: false });
  });

  it('repairs an idle drop quietly and waits longer each time', async () => {
    const { session, links } = setup();
    links[0]!.onClose(1006);
    expect(session.state.link).toBe('connecting');
    const waits: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const from = Date.now();
      while (links.length === i) await vi.advanceTimersByTimeAsync(50);
      waits.push(Date.now() - from);
      links[i]!.onClose(1006);
    }
    expect(waits).toEqual([250, 1000, 2000, 5000]);
    expect(session.state.link).toBe('lost');
  });

  it('opens again at once when the token expired', () => {
    const { links } = setup();
    links[0]!.onClose(4401);
    vi.advanceTimersByTime(0);
    expect(links).toHaveLength(2);
  });

  it('reads the access again when the link is back, because a change meanwhile was told to nobody', () => {
    const { links, changed } = setup();
    expect(changed).not.toHaveBeenCalled();
    links[0]!.onClose(1006);
    vi.advanceTimersByTime(250);
    expect(changed).not.toHaveBeenCalled();
    links[1]!.onFrame(quiet);
    links[1]!.onFrame(quiet);
    expect(changed).toHaveBeenCalledOnce();
  });

  it.each(['paused', 'not_worn'])('reads the access again when a hold is refused with %s', (error) => {
    const { session, links, changed } = setup();
    session.press(1);
    links[0]!.onFrame({ type: 'error', error });
    expect(session.state.holding).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
  });

  it('gives up when access is over', () => {
    const { session, links, changed } = setup();
    links[0]!.onClose(4403);
    vi.advanceTimersByTime(60_000);
    expect(session.state.link).toBe('ended');
    expect(links).toHaveLength(1);
    expect(changed).toHaveBeenCalledOnce();
  });
});

describe('Parar', () => {
  it('lifts first and always calls the HTTP stop, held or not', async () => {
    const { session, sent, stops } = setup();
    session.press(1);
    void session.stop();
    expect(levels(sent)).toEqual([20, 'release']);
    expect(session.state).toMatchObject({ holding: false, stop: 'sending' });
    stops[0]!.resolve(quiet);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state.stop).toBe('done');
    await vi.advanceTimersByTimeAsync(1600);
    expect(session.state.stop).toBe('idle');
    void session.stop();
    expect(stops).toHaveLength(2);
  });

  it('stays failed until a stop is confirmed', async () => {
    const { session, stops } = setup();
    void session.stop();
    stops[0]!.reject(new ApiError(502, 'stop_failed', 'PiShock did not answer'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.state).toMatchObject({ stop: 'failed', stopReason: 'PiShock no responde.' });
    void session.stop();
    stops[1]!.resolve(quiet);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state).toMatchObject({ stop: 'done', stopReason: null });
  });

  it('shows a stop nobody confirmed, whoever asked for it', () => {
    const { session, links } = setup();
    links[0]!.onFrame({ ...quiet, stopUnconfirmed: true });
    expect(session.state.stopUnconfirmed).toBe(true);
  });
});

it('releases when it closes in the middle of a hold', () => {
  const { session, sent } = setup();
  session.press(1);
  session.close();
  expect(levels(sent)).toEqual([20, 'release']);
});
