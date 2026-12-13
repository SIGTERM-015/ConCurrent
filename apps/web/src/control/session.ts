// The control's state machine: hold sends the level with a heartbeat, release sends stop, a dropped link freezes.
// It owns no DOM, so the print, the keyboard and the stepper all drive the same rules.
import {
  allowedModes,
  defaultModeFor,
  type ApiClient,
  type Device,
  type Frame,
  type LiveLink,
  type Mode,
} from '../api/client';
import { clampLevel, hapticFor, type Haptic } from './gesture';

export const HEARTBEAT_MS = 400;
/** While holding, the device answers every heartbeat. No answer for this long means the link is gone. */
export const STALE_MS = 1500;

export type ControlState = {
  /** The live link to the device session: opening, up, or lost (frozen on the last acknowledgement). */
  link: 'connecting' | 'up' | 'lost';
  /** Something is holding the control right now. */
  holding: boolean;
  /** The level this client asks for while holding. Shows the agreed start when idle. */
  level: number;
  atCap: boolean;
  /** Last level the device acknowledged, and when. Frozen when the link drops. */
  acknowledged: number;
  ackAt: string | null;
  /** Currently selected mode. Null if the user only has shock allowed and has not confirmed Electro yet. */
  mode: Mode | null;
  /** Whether Electro has been explicitly confirmed during this session. Never persists across sessions. */
  electroArmed: boolean;
};

type Listener = (state: ControlState) => void;

export class ControlSession {
  private link: LiveLink | null = null;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener>();
  private _state: ControlState;
  readonly modes: readonly Mode[];

  constructor(
    private readonly api: ApiClient,
    readonly device: Device,
    private readonly buzz: (pattern: Haptic) => void = () => {},
  ) {
    this.modes = allowedModes(device.grant, device.isOwner);
    const initialMode = defaultModeFor(device.grant, device.isOwner);
    this._state = {
      link: 'connecting',
      holding: false,
      level: clampLevel(device.start, device.cap),
      atCap: false,
      acknowledged: 0,
      ackAt: null,
      mode: initialMode,
      electroArmed: false,
    };
  }

  get state() {
    return this._state;
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    fn(this._state);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<ControlState>) {
    this._state = { ...this._state, ...patch };
    for (const fn of this.listeners) fn(this._state);
  }

  /**
   * Select a mode. Shock (Electro) requires `confirmElectro: true` the first time in this session,
   * so it can never be entered accidentally or as a default.
   */
  selectMode(mode: Mode, options?: { confirmElectro?: boolean }): boolean {
    if (!this.modes.includes(mode)) return false;
    if (this._state.holding) this.release();
    if (mode === 'shock') {
      if (!this._state.electroArmed && !options?.confirmElectro) return false;
      this.set({ mode: 'shock', electroArmed: true });
      return true;
    }
    this.set({ mode });
    return true;
  }

  connect() {
    this.link?.close();
    if (this._state.link === 'lost') {
      this.set({ link: 'connecting', level: clampLevel(this.device.start, this.device.cap) });
    }
    const link = this.api.live(this.device.id, {
      onFrame: (frame) => this.onFrame(frame),
      onClose: () => {
        if (this.link === link) this.lose();
      },
    });
    this.link = link;
  }

  private onFrame(frame: Frame) {
    if (!frame.connected) return this.lose();
    if (this._state.holding) this.armWatchdog();
    this.set({ link: 'up', acknowledged: frame.acknowledged, ackAt: frame.ackAt ?? this._state.ackAt });
  }

  /** Link gone: stop sending, keep the last acknowledged level and time on screen. */
  lose() {
    if (this._state.link === 'lost') return;
    this.stopHeartbeat();
    this.link?.close();
    this.link = null;
    this.set({ link: 'lost', holding: false, atCap: false, level: this._state.acknowledged });
  }

  /** Begin a hold, at the agreed start unless a level is given. Returns false when the control cannot be held. */
  press(level = this.device.start): boolean {
    if (this._state.link !== 'up' || this._state.holding) return false;
    if (this._state.mode === null) return false;
    if (this._state.mode === 'shock' && !this._state.electroArmed) return false;
    const start = clampLevel(level, this.device.cap);
    const hitCap = !this.device.isOwner && start === this.device.cap;
    this.set({ holding: true, level: start, atCap: hitCap });
    this.buzz(11);
    this.sendHold();
    this.heartbeat = setInterval(() => this.sendHold(), HEARTBEAT_MS);
    this.armWatchdog();
    return true;
  }

  /** Ask for a level while holding. Clamped to the cap (100 for owner); reaching an invited cap knocks harder. */
  move(level: number) {
    if (!this._state.holding) return;
    const next = clampLevel(level, this.device.cap);
    const prev = this._state.level;
    if (next === prev) return;
    const pattern = hapticFor(prev, next, this.device.cap);
    if (pattern !== null) this.buzz(pattern);
    const hitCap = !this.device.isOwner && next === this.device.cap;
    this.set({ level: next, atCap: hitCap });
    this.sendHold();
  }

  /** Lift: the device goes to zero. */
  release() {
    if (!this._state.holding) return;
    this.stopHeartbeat();
    this.link?.send({ type: 'release' });
    this.buzz(0);
    this.set({ holding: false, atCap: false, level: clampLevel(this.device.start, this.device.cap) });
  }

  /** The separate Parar control: release, plus a plain HTTP stop that works without the live link. */
  async stop() {
    this.release();
    await this.api.stop(this.device.id);
  }

  close() {
    this.stopHeartbeat();
    this.link?.close();
    this.link = null;
    this.listeners.clear();
  }

  private sendHold() {
    const mode = this._state.mode;
    if (!mode) return;
    this.link?.send({ type: 'hold', level: this._state.level, mode });
  }

  private armWatchdog() {
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.lose(), STALE_MS);
  }

  private stopHeartbeat() {
    clearInterval(this.heartbeat);
    clearTimeout(this.watchdog);
    this.heartbeat = undefined;
  }
}
