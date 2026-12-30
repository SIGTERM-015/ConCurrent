// The control's state machine. A hold sends its level with a heartbeat, lifting sends a release, a dropped link
// freezes. It owns no DOM, so the print, the keyboard and the dial drive the same rules through one grip.
import { CLOSE_DENIED, CLOSE_EXPIRED, type DeviceView, type LiveFrame, type StateFrame, type Way } from '@concurrent/core';
import {
  allowedModes,
  ApiError,
  defaultMode,
  type ApiClient,
  type Device,
  type LiveLink,
  type Mode,
} from '../api/client';
import { explain, explainCode, explainReason } from '../api/errors';
import { t } from '../ui/language';
import { clampLevel, hapticFor, levelAlong, levelForShare, type Haptic } from './gesture';
import { routeOf } from './way';

const HEARTBEAT_MS = 400;
/** At most ten level messages a second, however fast the finger moves. */
const LEVEL_GAP_MS = 100;
/** How often a rhythm looks up its level. */
const BEAT_MS = 50;
/** The Worker answers every message. No answer for this long means the link is gone. */
const STALE_MS = 1500;
/** A release is answered once the provider has confirmed the stop, retries included. */
const RELEASED_MS = 15_000;
const OPEN_TIMEOUT_MS = 10_000;
const PING_MS = 2000;
const RETRY_MS = [250, 1000, 2000, 5000, 10_000, 30_000];
/** A link that lasted less than this does not start the retry delays over. */
const STEADY_MS = 5000;
const STOPPED_SHOWN_MS = 1600;
/** Where a touch begins when several devices go together, of the most that each one allows. */
const FIRST_SHARE = 20;
/** How much longer than its own time a tap may take when a vibration goes before its shock. The Worker says when it is over, and this is for when it does not. */
const WARNING_MS = 5000;

export type ControlState = {
  /** `lost` freezes the last confirmed level while it keeps trying. `ended` means access is over. */
  link: 'connecting' | 'up' | 'lost' | 'ended';
  holding: boolean;
  /** The level being sent or, at rest, the one the next touch will send. While the link is lost, the last confirmed. */
  level: number;
  atCap: boolean;
  /** What the device last confirmed, whoever asked for it. */
  acknowledged: number;
  ackAt: number | null;
  mode: Mode | null;
  simulated: boolean;
  /** How the last stop asked for on its own went. */
  stop: 'idle' | 'sending' | 'done' | 'failed';
  stopReason: string | null;
  /** The provider refused or did not answer the last stop, whoever sent it. */
  stopUnconfirmed: boolean;
  /** Someone else is using it. Then only the owner can touch, and takes over. */
  busy: boolean;
  /** The vibration that goes before a shock is on its way, and the shock is next. */
  warning: boolean;
  /** The way of what is playing. Null while nothing is. */
  way: Way | null;
  /** Why the last hold ended by itself. */
  notice: string | null;
};
/** What is holding the control: a pointer id, a key, or PLAYING when it goes on by itself. */
export type Grip = number | string;
export const PLAYING = 'playing';
/** The grip of a session that goes along with another one. */
const LED = 'led';
type Listener = (state: ControlState) => void;
/** A hold that ends by itself. When a vibration may go before its shock, the Worker counts the time, because only it knows. */
type Timed = { ms: number; byWorker: boolean; begun: boolean; over: boolean };

export class ControlSession {
  readonly modes: readonly Mode[];
  private _state: ControlState;
  private readonly listeners = new Set<Listener>();
  private grip: Grip | null = null;
  /** The level a touch starts at. Only `aim` moves it, and it goes back to the start with every mode. */
  private target: number;
  private link: LiveLink | null = null;
  private nextHold: ReturnType<typeof setTimeout> | undefined;
  private lastHoldAt = -Infinity;
  private beat: ReturnType<typeof setInterval> | undefined;
  private playEnd: ReturnType<typeof setTimeout> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private stopShown: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private upAt = 0;
  private stops = 0;
  /** Devices that go along, each on its own link and with the same share of its own cap. */
  private others: readonly ControlSession[] = [];
  private leader: ControlSession | null = null;
  private timed: Timed | null = null;
  /** It let go, and nobody has said yet that the output ended. */
  private owed = false;
  /** What `settled()` said when the listeners were last told. It is no part of the state. */
  private toldSettled = true;
  /** The vibration this person wants before their own shocks, at most once every this many seconds. Null is none. */
  warn: number | null = null;
  /** The ways to the device as they are now. They come and go without another session. */
  ways: DeviceView['ways'];

  constructor(
    private readonly api: ApiClient,
    readonly device: Device,
    private readonly buzz: (pattern: Haptic) => void = () => {},
    /** What this person may do has changed, or may have without a word reaching us, so whatever was loaded is old. */
    private readonly onAccessChange: () => void = () => {},
  ) {
    this.modes = allowedModes(device);
    this.ways = device.ways;
    this.target = clampLevel(device.start, device.cap);
    this._state = {
      link: 'connecting',
      holding: false,
      level: this.target,
      atCap: false,
      acknowledged: 0,
      ackAt: null,
      mode: defaultMode(device),
      simulated: !device.linked,
      stop: 'idle',
      stopReason: null,
      stopUnconfirmed: false,
      busy: false,
      warning: false,
      way: null,
      notice: null,
    };
  }

  get state() {
    return this._state;
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    fn(this._state);
    return () => void this.listeners.delete(fn);
  }

  /** Tells it only when something changed, because a hold that stays still has an answer every 400 ms. */
  private set(patch: Partial<ControlState>) {
    const before = this._state;
    this._state = { ...before, ...patch };
    const settled = this.settled();
    // Each pulse has a time of its own, which is only on the screen without a link. Until then it goes with whatever else is told.
    const isNew = (Object.keys(patch) as (keyof ControlState)[]).some((name) => this._state[name] !== before[name] && (name !== 'ackAt' || this.frozen()));
    if (!isNew && settled === this.toldSettled) return;
    this.toldSettled = settled;
    for (const fn of this.listeners) fn(this._state);
  }

  /** Every mode starts at the agreed level, never at another mode's. */
  selectMode(mode: Mode): boolean {
    if (!this.modes.includes(mode)) return false;
    this.release();
    this.target = this.start();
    this.set({ mode, notice: null, ...(this.frozen() ? {} : { level: this.target }) });
    return true;
  }

  /** The agreed level. With others along it is that share of the cap: 20 of 25 here would be 80 of 100 there. */
  private start() {
    const { start, cap } = this.device;
    return this.others.length ? Math.min(start, levelForShare(FIRST_SHARE, cap)) : clampLevel(start, cap);
  }

  /** From the next touch on, these go along. One that is refused or cut stays out until then, and the rest go on. */
  lead(others: readonly ControlSession[]) {
    for (const other of this.others) if (!others.includes(other)) other.release(LED), (other.leader = null);
    for (const other of others) other.leader = this;
    const alone = !this.others.length;
    this.others = others;
    if (!alone || !others.length) return;
    // What was chosen alone stays as the number on screen, and from now on it is a share. So nobody gets more for going along.
    const { start, cap } = this.device;
    this.target = this.target === clampLevel(start, cap) ? this.start() : levelForShare(this.target, cap);
    if (!this._state.holding && !this.frozen()) this.set({ level: this.target });
  }

  // Link

  connect() {
    clearTimeout(this.retry);
    this.link?.close();
    const link = this.api.live(this.device.id, {
      onFrame: (frame) => this.link === link && this.onFrame(frame),
      onClose: (code) => this.link === link && this.lose(code),
    });
    this.link = link;
    this.watch(OPEN_TIMEOUT_MS);
  }

  /** Check the link now instead of when it is needed: the page is back in view or the network is back. */
  wake() {
    if (this._state.link === 'ended' || this._state.holding) return;
    if (this._state.link !== 'up') return this.connect();
    if (this.link?.send({ type: 'release' })) this.watch(PING_MS);
    else this.lose();
  }

  /** The control is in view, so a touch may come at any moment. */
  warm() {
    if (this._state.link === 'up') this.link?.send({ type: 'ready' });
  }

  private onFrame(frame: LiveFrame) {
    clearTimeout(this.watchdog);
    if (this._state.holding && !this.timed?.over) this.watch(STALE_MS);
    if (frame.type === 'access') return this.onAccessChange();
    if (frame.type === 'error') return this.onError(frame.error, frame.detail);
    if (this._state.link !== 'up') {
      const back = this.upAt > 0;
      this.upAt = Date.now();
      this.set({ link: 'up', level: this.target });
      // The Worker says only once that access changed, and nobody was listening.
      if (back) this.onAccessChange();
    }
    this.show(frame);
  }

  private show(frame: StateFrame) {
    const quiet = frame.requestedLevel === 0 && !frame.warning && !frame.stopUnconfirmed;
    const relinked = frame.simulated !== this._state.simulated;
    if (frame.requestedLevel === 0 && !frame.warning) this.owed = false;
    this.set({
      acknowledged: frame.acknowledgedLevel,
      ackAt: frame.lastAckAt,
      simulated: frame.simulated,
      stopUnconfirmed: frame.stopUnconfirmed,
      busy: frame.busy,
      warning: frame.warning,
      way: frame.way,
      // What the other person interrupted is old news once they are done.
      ...(this._state.busy && !frame.busy ? { notice: null } : {}),
      ...(this._state.link === 'lost' ? { level: frame.acknowledgedLevel } : {}),
      ...(this._state.stop === 'failed' && quiet ? { stop: 'idle', stopReason: null } : {}),
    });
    if (relinked) this.onAccessChange();
    // At 0 the device is quiet and the tap goes on. What someone else was doing is not this tap.
    if (!this.timed?.byWorker || this._state.level === 0 || frame.busy) return;
    if (frame.mode !== null) this.timed.begun = true;
    else if (this.timed.begun) this.finish();
  }

  private onError(code: string, detail?: string) {
    // Heartbeats already on their way when a hold ends are refused too. Only the first answer matters.
    const late = code === 'release_required' || code === 'heartbeat_lost';
    if (!this._state.holding && late) return;
    if (code === 'release_required' && this.timed?.begun) return this.finish();
    this.release();
    if (code === 'busy') return this.set({ busy: true });
    // On the live link this only means that the device goes another way now: another shocker, or on or off a cable.
    this.set({ notice: code === 'cancelled' ? t('La conexión del aparato ha cambiado. Toca otra vez.', 'The connection of the device changed. Touch again.') : explainCode(code, detail) });
    if (['paused', 'not_worn', 'mode_denied', 'expired', 'device_not_found', 'view_required'].includes(code)) this.onAccessChange();
  }

  /** The device is back, so why the last hold ended is old news. */
  forget() {
    if (this._state.notice) this.set({ notice: null });
  }

  /** The link is gone: end the hold and try again. Coming back never brings a hold back with it. */
  lose(code?: number) {
    if (this._state.link === 'ended') return;
    clearTimeout(this.watchdog);
    this.link?.close();
    this.link = null;
    const cut = this._state.holding;
    if (cut) {
      this.endHold();
      this.target = this.start();
      this.set({ notice: t('Se ha cortado la conexión y se ha parado. Toca otra vez.', 'The connection dropped and it stopped. Touch again.') });
      // The Worker ends the output by itself when the heartbeats stop. This gets there sooner if it can.
      this.cut();
    }
    if (code === CLOSE_DENIED) return this.end();
    if (this._state.link === 'up' && Date.now() - this.upAt >= STEADY_MS) this.failures = 0;
    const failures = this.failures++;
    // At rest the first drops are repaired without a word.
    if (cut || failures >= 2 || this._state.link === 'lost') this.set({ link: 'lost', level: this._state.acknowledged });
    else this.set({ link: 'connecting' });
    if (failures === 1) void this.checkAccess();
    clearTimeout(this.retry);
    const delay = code === CLOSE_EXPIRED && failures === 0 ? 0 : RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
    this.retry = setTimeout(() => this.connect(), delay);
  }

  /** A refused upgrade looks like any dropped link from a browser, so ask over HTTP. */
  private async checkAccess() {
    try {
      await this.api.device(this.device.id);
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) this.end();
    }
  }

  private end() {
    if (this._state.link === 'ended') return;
    clearTimeout(this.retry);
    clearTimeout(this.watchdog);
    this.link?.close();
    this.link = null;
    this.set({ link: 'ended' });
    this.onAccessChange();
  }

  private watch(ms: number) {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.lose(), ms);
  }
  private frozen() {
    return this._state.link === 'lost' || this._state.link === 'ended';
  }

  // Hold

  heldBy(grip: Grip) {
    return this.grip === grip;
  }

  /** Whether a touch would do something now. */
  ready() {
    return this._state.link === 'up' && this.grip === null && this._state.mode !== null && this.device.worn && !this.device.grant.paused && (!this._state.busy || this.device.owner);
  }

  /** Begin a hold, at the level on screen unless told otherwise. False when it cannot be held or something already holds it. */
  press(grip: Grip, from = this.target, forMs?: number): boolean {
    const { mode } = this._state;
    if (!this.ready() || mode === null) return false;
    this.grip = grip;
    const level = clampLevel(from, this.device.cap);
    if (forMs !== undefined) {
      const byWorker = mode === 'shock' && level > 0 && (this.warn !== null || this.device.grant.warn !== undefined);
      this.timed = { ms: forMs, byWorker, begun: false, over: false };
      this.playEnd = setTimeout(() => this.finish(), byWorker ? forMs + WARNING_MS : forMs);
    }
    this.set({ holding: true, level, atCap: this.walled(level), notice: null });
    this.buzz(11);
    this.sendHold();
    this.watch(STALE_MS);
    for (const other of this.others) {
      other.warn = this.warn;
      if (other.state.mode === mode || other.selectMode(mode)) other.press(LED, this.levelOf(other, level), forMs);
    }
    return true;
  }

  /** A hold whose level follows `levelAt`, by the time since it began. With `forMs` it lets go by itself. */
  play(grip: Grip, levelAt: (ms: number) => number, forMs?: number): boolean {
    if (!this.press(grip, levelAt(0), forMs)) return false;
    const from = Date.now();
    this.beat = setInterval(() => this.follow(levelAt(Date.now() - from)), BEAT_MS);
    return true;
  }

  /** The time of this hold is over. It lets go once the ones that go along are done too: each may have a vibration first. */
  private finish() {
    if (!this.timed || this.timed.over) return;
    this.timed.over = true;
    clearTimeout(this.playEnd);
    clearTimeout(this.nextHold);
    (this.leader ?? this).settle();
    if (this.grip !== null && this.link?.send({ type: 'release' })) this.watch(RELEASED_MS);
  }
  private settle() {
    if (this.timed?.over && this.others.every((other) => !other.heldBy(LED) || other.timed?.over)) this.release();
  }

  /** The finger moved. The level goes out now, or as soon as the message rate allows. */
  move(level: number) {
    if (!this._state.holding) return;
    const pattern = hapticFor(this._state.level, clampLevel(level, this.device.cap), this.device.cap);
    if (pattern !== null) this.buzz(pattern);
    this.follow(level);
  }

  private follow(level: number) {
    const next = clampLevel(level, this.device.cap);
    if (next === this._state.level) return;
    this.set({ level: next, atCap: this.walled(next) });
    for (const other of this.others) if (other.heldBy(LED)) other.follow(this.levelOf(other, next));
    this.scheduleHold(Math.max(0, this.lastHoldAt + LEVEL_GAP_MS - Date.now()));
  }

  /** What one that goes along gets while this one is at `level`. */
  levelOf(other: ControlSession, level = this._state.level) {
    return levelAlong(level, this.device.cap, other.device.cap);
  }

  /** One step from the level on screen. */
  step(delta: number) {
    this.aim(this._state.level + delta);
  }

  /** Choose the level the next touch starts at. During a hold it moves that too. */
  aim(level: number) {
    if (this.frozen()) return;
    const next = clampLevel(level, this.device.cap);
    this.target = next;
    if (this._state.holding) this.move(next);
    else this.set({ level: next });
  }

  /** Lift. Without a grip it ends any hold, with one only the hold of that grip. */
  release(grip?: Grip) {
    if (this.grip === null || (grip !== undefined && grip !== this.grip)) return;
    this.endHold();
    clearTimeout(this.watchdog);
    this.set({ level: this.target });
    if (this.link?.send({ type: 'release' })) this.watch(RELEASED_MS);
    else this.cut();
  }

  private endHold() {
    this.grip = null;
    this.owed = true;
    this.timed = null;
    clearTimeout(this.nextHold);
    clearInterval(this.beat);
    clearTimeout(this.playEnd);
    this.buzz(0);
    this.set({ holding: false, atCap: false });
    for (const other of this.others) other.release(LED);
    this.leader?.settle();
  }

  private walled(level: number) {
    return !this.device.owner && level === this.device.cap;
  }
  private sendHold() {
    const { level, mode } = this._state;
    if (this.grip === null || mode === null || this.timed?.over) return;
    this.lastHoldAt = Date.now();
    this.link?.send({
      type: 'hold',
      level,
      mode,
      ...(mode === 'shock' && this.warn !== null && { warn: this.warn }),
      ...(this.timed?.byWorker && { forMs: this.timed.ms }),
      ...routeOf(this.device.id, this.ways),
    });
    this.scheduleHold(HEARTBEAT_MS);
  }
  private scheduleHold(ms: number) {
    clearTimeout(this.nextHold);
    if (ms === 0) this.sendHold();
    else this.nextHold = setTimeout(() => this.sendHold(), ms);
  }

  // Stop

  /** End the output without the live link. Only a failure is worth a word, and not to someone who lost access. */
  private cut() {
    const turn = this.stops;
    this.api.stop(this.device.id).then(
      (frame) => this.show(frame),
      (error) => {
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status);
        if (turn === this.stops && !denied) this.failStop(error);
      },
    );
  }
  private failStop(error: unknown) {
    const refused = error instanceof ApiError && error.code === 'stop_failed';
    this.set({ stop: 'failed', stopReason: !refused ? explain(error) : error.detail ? explainReason(error.detail) : null });
  }

  /** Release, and a plain HTTP stop that needs no live link. Works in every state. */
  async stop() {
    this.release();
    const turn = ++this.stops;
    clearTimeout(this.stopShown);
    this.set({ stop: 'sending', notice: null });
    try {
      const frame = await this.api.stop(this.device.id);
      if (turn !== this.stops) return;
      this.show(frame);
      if (frame.stopUnconfirmed) return this.set({ stop: 'failed', stopReason: null });
      this.set({ stop: 'done', stopReason: null });
      this.stopShown = setTimeout(() => this.set({ stop: 'idle' }), STOPPED_SHOWN_MS);
    } catch (error) {
      if (turn === this.stops) this.failStop(error);
    }
  }

  /** Whether the device is known to have ended what this one sent. Whoever goes somewhere else before that still has to hear if it did not. */
  settled() {
    const { stop, stopUnconfirmed } = this._state;
    return this.grip === null && !this.owed && stop === 'idle' && !stopUnconfirmed;
  }

  close() {
    this.release();
    for (const timer of [this.watchdog, this.retry, this.stopShown, this.nextHold]) clearTimeout(timer);
    this.listeners.clear();
    this.link?.close();
    this.link = null;
  }
}
