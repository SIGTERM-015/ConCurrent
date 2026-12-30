import type { Grant, LiveMessage, StateFrame } from '@concurrent/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, toDevice, type ApiClient, type LiveHandlers } from '../api/client';
import { lent, QUIET } from '../samples';
import { ControlSession, PLAYING, type ControlState } from './session';
import type { Haptic } from './gesture';
import { heartPlayer } from './heart';
import { player } from './touch';
import { choose } from './way';

const START = new Date('2026-12-13T20:15:00Z').getTime();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

/** A Worker that answers every message at once with what was asked, until told otherwise. */
function setup({ owner = false, warn = undefined as number | undefined, id = 'd1', cap = 60, buzz = (_: Haptic) => {} } = {}) {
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
          handlers.onFrame({ ...QUIET, mode: message.type === 'hold' && level > 0 ? message.mode : null, requestedLevel: level, acknowledgedLevel: level, lastAckAt: Date.now() });
          return true;
        },
        close() {},
      };
    },
    stop: () => new Promise<StateFrame>((resolve, reject) => stops.push({ resolve, reject })),
    device: async () => device,
  } as unknown as ApiClient;
  const device = toDevice({ ...lent({ maxIntensity: cap, maxDuration: 15, ...(warn !== undefined && { warn }) }), id, owner });
  const changed = vi.fn();
  const session = new ControlSession(api, device, buzz, changed);
  session.connect();
  links[0]!.onFrame(QUIET);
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
  it('follows a rhythm, rests at 0 without letting go, and stops on Stop', () => {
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
  const warned: StateFrame = { ...QUIET, mode: 'shock', warning: true };
  const shocked: StateFrame = { ...QUIET, mode: 'shock', requestedLevel: 20, acknowledgedLevel: 20 };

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
    links[0]!.onFrame(QUIET);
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
    links[0]!.onFrame(QUIET);
    expect(session.state.holding).toBe(true);
    links[0]!.onFrame(warned);
    links[0]!.onFrame(QUIET);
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
    other.links[0]!.onFrame(QUIET);
    expect(other.session.state.holding).toBe(false);
    expect(lead.session.state.holding).toBe(false);
  });
});

describe('the level on screen is the level sent', () => {
  it('starts Shock at the agreed level, whatever was chosen for another mode', () => {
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
    links[0]!.onFrame(QUIET);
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
    expect(session.state).toMatchObject({ holding: false, notice: 'El USB no está conectado.' });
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
    links[1]!.onFrame(QUIET);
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
    links[1]!.onFrame(QUIET);
    links[1]!.onFrame(QUIET);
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

describe('Stop', () => {
  it('lifts first and always calls the HTTP stop, held or not', async () => {
    const { session, sent, stops } = setup();
    session.press(1);
    void session.stop();
    expect(levels(sent)).toEqual([20, 'release']);
    expect(session.state).toMatchObject({ holding: false, stop: 'sending' });
    stops[0]!.resolve(QUIET);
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
    stops[1]!.resolve(QUIET);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.state).toMatchObject({ stop: 'done', stopReason: null });
  });

  it('shows a stop nobody confirmed, whoever asked for it', () => {
    const { session, links } = setup();
    links[0]!.onFrame({ ...QUIET, stopUnconfirmed: true });
    expect(session.state.stopUnconfirmed).toBe(true);
  });
});

it('releases when it closes in the middle of a hold', () => {
  const { session, sent } = setup();
  session.press(1);
  session.close();
  expect(levels(sent)).toEqual([20, 'release']);
});

describe('the way', () => {
  const both = [{ way: 'usb' as const, online: true }, { way: 'wifi' as const, online: true }];
  const holdsOf = (sent: LiveMessage[]) => sent.filter((m) => m.type === 'hold').map(({ way, failover }) => ({ way, failover }));

  it('goes with every message of a hold, also when it is chosen meanwhile, and only when there are two', () => {
    const { session, sent } = setup({ id: 'two-ways' });
    choose('two-ways', { way: 'wifi', failover: false });
    session.press(1);
    session.ways = both;
    vi.advanceTimersByTime(400);
    choose('two-ways', { way: 'usb', failover: true });
    vi.advanceTimersByTime(400);
    session.release(1);
    expect(holdsOf(sent)).toEqual([{ way: undefined, failover: undefined }, { way: 'wifi', failover: false }, { way: 'usb', failover: undefined }]);
  });

  it('that is playing is what the server says', () => {
    const { session, links } = setup();
    links[0]!.onFrame({ ...QUIET, mode: 'vibrate', requestedLevel: 20, way: 'wifi' });
    expect(session.state.way).toBe('wifi');
    links[0]!.onFrame(QUIET);
    expect(session.state.way).toBe(null);
  });
});

describe('several devices together', () => {
  /** One that leads and the ones that go along, by their caps. `owner` leads with 100. */
  function group(lead: number | 'owner', ...caps: number[]) {
    const first = lead === 'owner' ? setup({ owner: true }) : setup({ cap: lead });
    const along = caps.map((cap, i) => setup({ cap, id: `a${i}` }));
    first.session.lead(along.map((a) => a.session));
    return { lead: first, along, all: [first, ...along] };
  }
  const sentBy = (all: Array<{ sent: LiveMessage[] }>) => all.map(({ sent }) => levels(sent));

  it('sends each one its share while the finger moves, and stops them all', () => {
    const { lead, all } = group('owner', 100, 40, 25, 0);
    lead.session.press(1);
    for (const level of [50, 100, 1, 0]) vi.advanceTimersByTime(100), lead.session.move(level);
    vi.advanceTimersByTime(100);
    lead.session.release(1);
    expect(sentBy(all)).toEqual([
      [20, 50, 100, 1, 0, 'release'],
      [20, 50, 100, 1, 0, 'release'],
      [8, 20, 40, 1, 0, 'release'],
      [5, 12, 25, 1, 0, 'release'],
      [],
    ]);
  });

  it('begins at a fifth of each one when the one that leads has the low cap, and tops them all at once', () => {
    const { lead, all } = group(25, 100, 40);
    expect(lead.session.state.level).toBe(5);
    lead.session.press(1);
    vi.advanceTimersByTime(100);
    lead.session.move(24);
    expect(lead.session.state.atCap).toBe(false);
    vi.advanceTimersByTime(100);
    lead.session.move(60);
    expect(lead.session.state).toMatchObject({ level: 25, atCap: true });
    lead.session.release(1);
    expect(sentBy(all)).toEqual([[5, 24, 25, 'release'], [20, 96, 100, 'release'], [8, 38, 40, 'release']]);
  });

  it('gives nobody more for going along: what was chosen alone is a share from then on', () => {
    const lead = setup({ cap: 40 });
    const other = setup({ owner: true, id: 'd2' });
    lead.session.aim(40);
    lead.session.lead([other.session]);
    expect(lead.session.state.level).toBe(16);
    lead.session.press(1);
    lead.session.release(1);
    expect(sentBy([lead, other])).toEqual([[16, 'release'], [40, 'release']]);
    // Another one in its place changes nothing, and alone again it stays where it was.
    const third = setup({ cap: 100, id: 'd3' });
    lead.session.lead([third.session]);
    expect(lead.session.state.level).toBe(16);
    lead.session.lead([]);
    expect(lead.session.state.level).toBe(16);
  });

  it('begins at the same fifth when the cap is under it, before and after a change of mode', () => {
    const { lead } = group(10, 100);
    expect(lead.session.state.level).toBe(2);
    lead.session.selectMode('sound');
    expect(lead.session.state.level).toBe(2);
  });

  it('goes back to that fifth with every mode, and after a drop', () => {
    const { lead, along } = group(40, 100);
    lead.session.aim(40);
    lead.session.selectMode('shock');
    expect(lead.session.state.level).toBe(8);
    lead.session.aim(40);
    lead.session.press(1);
    expect(levels(along[0]!.sent)).toEqual([100]);
    lead.session.lose();
    lead.session.connect();
    lead.links.at(-1)!.onFrame(QUIET);
    expect(lead.session.state.level).toBe(8);
  });

  it('changes nothing for an owner whose devices all have 100', () => {
    const { lead, all } = group('owner', 100, 100);
    expect(lead.session.state.level).toBe(20);
    lead.session.aim(37);
    lead.session.press(1);
    expect(sentBy(all)).toEqual([[37], [37], [37]]);
  });

  it('a rhythm, a pulse and a tap keep the share too', () => {
    const { lead, all } = group(40, 100);
    lead.session.play(PLAYING, player(() => ({ rhythm: 'pulse', speed: 100, range: [10, 30] })));
    vi.advanceTimersByTime(550);
    lead.session.release(PLAYING);
    expect(sentBy(all)).toEqual([[30, 30, 0, 'release'], [75, 75, 0, 'release']]);
    for (const { sent } of all) sent.length = 0;
    lead.session.play(PLAYING, heartPlayer(() => ({ rule: 'above', limit: 100, range: [5, 20], bpm: 120 })));
    lead.session.release(PLAYING);
    expect(sentBy(all)).toEqual([[20, 'release'], [50, 'release']]);
    for (const { sent } of all) sent.length = 0;
    lead.session.play(PLAYING, () => 13, 300);
    vi.advanceTimersByTime(300);
    // The one that leads says it when its time is over, and again when everyone's is.
    expect(sentBy(all)).toEqual([[13, 'release', 'release'], [32, 'release']]);
  });

  it('one that is changed for another in the middle of a hold lets go, and the new one waits for the next touch', () => {
    const { lead, along } = group('owner', 40);
    lead.session.press(1);
    const now = setup({ cap: 10, id: 'a0' });
    lead.session.lead([now.session]);
    vi.advanceTimersByTime(100);
    lead.session.move(100);
    expect(sentBy([lead, ...along, now])).toEqual([[20, 100], [8, 'release'], []]);
    lead.session.release(1);
    lead.session.press(2);
    expect(levels(now.sent)).toEqual([2]);
    // The one that leads is closed when its own cap changes, and takes everyone with it.
    lead.session.close();
    expect(levels(now.sent)).toEqual([2, 'release']);
  });

  it('knocks at the top of the one that leads, and not of the others', () => {
    const felt: Haptic[] = [];
    const lead = setup({ cap: 40, buzz: (pattern) => felt.push(pattern) });
    lead.session.lead([setup({ cap: 10, id: 'low' }).session]);
    lead.session.press(1);
    lead.session.move(39);
    lead.session.move(40);
    expect(felt).toEqual([11, 7, [22, 18, 55]]);
  });

  it('one that leads with a cap of 0 sends nothing to anyone', () => {
    const { lead, all } = group(0, 100);
    expect(lead.session.press(1)).toBe(false);
    lead.session.aim(50);
    expect(lead.session.state.level).toBe(0);
    expect(sentBy(all)).toEqual([[], []]);
  });
});

describe('leaving a device', () => {
  it('is settled only once the device said that the output ended', () => {
    const { session, world, links } = setup();
    expect(session.settled()).toBe(true);
    session.press(1);
    world.answering = false;
    session.release(1);
    expect(session.settled()).toBe(false);
    // An answer to a message that was on its way.
    links[0]!.onFrame({ ...QUIET, mode: 'vibrate', requestedLevel: 20, acknowledgedLevel: 20 });
    expect(session.settled()).toBe(false);
    links[0]!.onFrame({ ...QUIET, stopUnconfirmed: true });
    expect(session.settled()).toBe(false);
    links[0]!.onFrame(QUIET);
    expect(session.settled()).toBe(true);
  });
});

describe('telling the screen', () => {
  /** Counts what is told from here on. */
  const listen = (session: ControlSession) => {
    const told: ControlState[] = [];
    session.subscribe((state) => told.push(state));
    told.length = 0;
    return told;
  };

  it('says nothing for an answer that changes nothing on it, however long a hold lasts', () => {
    const { session, sent } = setup();
    session.press(1);
    vi.advanceTimersByTime(400);
    const told = listen(session);
    vi.advanceTimersByTime(4000);
    // Each of these confirmed another pulse.
    expect(levels(sent).slice(2)).toEqual(Array(10).fill(20));
    expect(told).toEqual([]);
    session.move(30);
    vi.advanceTimersByTime(100);
    expect(told.at(-1)).toMatchObject({ level: 30, acknowledged: 30 });
    session.release(1);
    expect(told.at(-1)).toMatchObject({ holding: false, acknowledged: 0 });
  });

  it('knows when the last pulse was confirmed by the time that the link is lost, and until it is back', async () => {
    const { session, links, stops } = setup();
    const told = listen(session);
    session.press(1);
    vi.advanceTimersByTime(4000);
    links[0]!.onClose(1006);
    expect(told.at(-1)).toMatchObject({ link: 'lost', acknowledged: 20, ackAt: START + 4000 });
    // The stop goes over HTTP, and what it confirms is what the screen says now.
    stops[0]!.resolve({ ...QUIET, acknowledgedLevel: 20, lastAckAt: START + 4100 });
    await vi.advanceTimersByTimeAsync(0);
    expect(told.at(-1)).toMatchObject({ link: 'lost', ackAt: START + 4100 });
  });

  it('says that a device which was left is settled, also when nothing on the screen changes with it', () => {
    const { session, world, links } = setup();
    world.answering = false;
    session.press(1);
    session.release(1);
    const settled: boolean[] = [];
    session.subscribe(() => settled.push(session.settled()));
    expect(settled).toEqual([false]);
    links[0]!.onFrame(QUIET);
    expect(settled).toEqual([false, true]);
  });
});
