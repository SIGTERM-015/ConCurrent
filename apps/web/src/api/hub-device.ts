// A device without a server: a hub that takes one order after another, and the rules that the Worker has for it, which here run
// in the page: apps/worker/src/session.ts. The offline panel has the hub on the cable of the phone, and the demo has none.
import {
  CABLE_TIMING,
  changed,
  checkCommand,
  HEARTBEAT_MS,
  longestMs,
  NOT_TAKEN,
  ONE_SHOCK_MS,
  STOP_RETRY_MS,
  WARNING,
  warningLevel,
  type CableOrder,
  type DeviceChange,
  type DeviceView,
  type DriverCommand,
  type LiveFrame,
  type LiveMessage,
  type StateFrame,
} from '@concurrent/core';
import { ApiError, toDevice, type LiveHandlers, type LiveLink, type Mode } from './client';
import type { ConcurrentHub } from './offline';

/** An order without an answer in this time has failed. */
const ANSWER_MS = 1500;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Hold = Extract<LiveMessage, { type: 'hold' }>;
type Unnumbered<T> = T extends unknown ? Omit<T, 'n'> : never;
/** One continuous output, delivered as a chain of short pulses. */
type Output = {
  mode: Mode;
  /** The level asked for. At 0 the output rests: the device is quiet, and heartbeats and limits go on. */
  level: number;
  warn: number | undefined;
  forMs: number;
  /** Null until the first pulse that is not a warning. */
  endsAt: number | null;
  heartbeatAt: number;
  /** When the next pulse is due if nothing changes. Infinity while one is on its way. */
  renewAt: number;
  /** When the last pulse left, and what it carried. Null while the device is quiet. */
  sentAt: number;
  playing: { mode: Mode; level: number } | null;
  /** Whether anything went to the hub. Then ending this must tell it to stop. */
  sent: boolean;
  /** Between the warning of a shock and the shock. */
  warning: boolean;
  /** The warning was felt, and nothing else has gone since. */
  warned: boolean;
  /** Until then a shock belongs to the one before, or to its warning, and needs no other. */
  clearUntil: number;
};

/** Who writes down what is sent, for the demo. */
type Log = { sent(mode: Mode, intensity: number): void; ended(): void };

/** One shocker of the hub, and what it is doing. */
export class HubDevice {
  private link: LiveHandlers | null = null;
  private output: Output | null = null;
  private shown: Pick<StateFrame, 'mode' | 'requestedLevel' | 'acknowledgedLevel' | 'lastAckAt' | 'stopUnconfirmed'> = {
    mode: null,
    requestedLevel: 0,
    acknowledgedLevel: 0,
    lastAckAt: null,
    stopUnconfirmed: false,
  };
  /** The output was cut under the finger, which has to lift before it can hold again. */
  private mustLift = false;
  private stopping: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the last shock that had a warning went. */
  private warnedAt = -Infinity;
  private orders = 0;
  private readonly unanswered = new Map<number, (ok: boolean) => void>();

  constructor(
    private readonly hub: Pick<ConcurrentHub, 'postMessage'>,
    private view: DeviceView,
    /** Only in the demo, where there is no hub. */
    private readonly demo?: Log,
  ) {}

  device() {
    const { pausedUntil } = this.view;
    if (pausedUntil && Date.parse(pausedUntil) <= Date.now()) this.view = changed(this.view, { paused: false });
    return toDevice(this.view);
  }
  change(what: DeviceChange) {
    this.view = changed(this.view, what);
    this.recheck();
    this.hub.postMessage(JSON.stringify({ device: this.view.id, change: what }));
  }
  /** The app says how it is now: the hub came or went. */
  renew(view: DeviceView) {
    this.view = view;
    this.recheck();
    this.push({ type: 'access' });
  }
  /** What of `out` may go now, or why nothing may. */
  private check({ mode, level }: Output): DriverCommand | { error: string; detail?: string } {
    if (this.view.online === false) return { error: 'send_failed', detail: NOT_TAKEN };
    const check = checkCommand(this.view, { mode, intensity: level, durationMs: CABLE_TIMING[this.view.kind].pulseMs }, Date.now(), null);
    return check.allowed ? (check.clamped as DriverCommand) : { error: check.reason };
  }
  /** Ends what is not allowed any more. */
  recheck() {
    const refused = this.output && this.check(this.output);
    if (refused && 'error' in refused) this.finish(this.output!, refused.error, refused.detail);
  }

  join(link: LiveHandlers): LiveLink {
    this.link = link;
    this.tell();
    return {
      send: (message) => {
        if (this.link !== link) return false;
        if (message.type === 'hold') this.hold(message);
        if (message.type === 'release') this.release();
        return true;
      },
      close: () => {
        if (this.link !== link) return;
        this.link = null;
        this.release();
      },
    };
  }

  private hold({ mode, level, warn, forMs = Infinity }: Hold) {
    const out = this.output;
    if (!out && level === 0) return this.tell();
    if (this.mustLift) return this.push({ type: 'error', error: 'release_required' });
    const heartbeatAt = Date.now();
    if (!out) {
      this.output = { mode, level, warn, forMs, endsAt: null, heartbeatAt, renewAt: Infinity, sentAt: 0, playing: null, sent: false, warning: false, warned: false, clearUntil: 0 };
      return void this.pulse(this.output);
    }
    Object.assign(out, { mode, level, warn, heartbeatAt });
    if (level === 0) void this.rest(out);
    // A pulse on its way plans the next one itself.
    if (out.renewAt !== Infinity) this.plan(out, out.renewAt);
    this.tell();
  }
  private release() {
    this.mustLift = false;
    if (this.take()?.sent) void this.halt();
    else this.tell();
  }
  /** The page is out of sight or going away. */
  leave() {
    if (this.output) this.finish(this.output);
  }
  /** Tells the hub to stop even when nothing seems to be running. */
  async stop() {
    if (this.take()) this.mustLift = true;
    if (!(await this.halt())) throw new ApiError(502, 'stop_failed', NOT_TAKEN);
    return this.frame();
  }

  /** Sends the next pulse of `out`, after checking again that it is still allowed. At rest it only checks. */
  private async pulse(out: Output): Promise<void> {
    out.renewAt = Infinity;
    // So that a stop that is tried again never ends what came after it.
    while (this.stopping) await this.stopping;
    if (this.output !== out) return;
    const now = Date.now();
    if (now - out.heartbeatAt >= HEARTBEAT_MS) return this.finish(out, 'heartbeat_lost');
    const allowed = this.check(out);
    if ('error' in allowed) return this.finish(out, allowed.error, allowed.detail);
    const { intensity } = allowed;
    const { mode, level, warning } = out;
    out.warning = false;
    if (out.warned && level > 0) {
      out.warned = false;
      if (mode === 'shock' && now < out.clearUntil) this.warnedAt = now;
    }
    if (mode === 'shock' && level > 0) {
      const due = now < out.clearUntil ? null : warningLevel(this.view, out.warn, now - this.warnedAt);
      if (due !== null) return this.forewarn(out, due, now);
      out.clearUntil = now + ONE_SHOCK_MS;
    }
    out.endsAt ??= now + Math.min(out.forMs, this.view.owner ? Infinity : longestMs(this.view.grant));
    const left = out.endsAt - now;
    const { minMs, pulseMs, renewMs } = CABLE_TIMING[this.view.kind];
    if (left < minMs) {
      // Too short for a pulse of its own. The one that plays goes on to its end, as long as it is what was asked for.
      const { playing } = out;
      if (left > 0 && playing?.mode === mode && playing.level === level) return this.plan(out, out.endsAt);
      return this.finish(out);
    }
    const renewAt = left - renewMs < minMs ? out.endsAt : now + renewMs;
    if (level === 0) {
      this.plan(out, renewAt);
      if (!warning) return;
      this.shown = { ...this.shown, mode: null };
      return this.tell();
    }
    Object.assign(out, { playing: { mode, level }, sentAt: now, sent: true });
    this.shown = { ...this.shown, mode, requestedLevel: intensity, stopUnconfirmed: false };
    if (warning) this.tell();
    this.demo?.sent(mode, intensity);
    const taken = await this.order({ type: 'pulse', mode, intensity, ms: Math.min(pulseMs, left), at: now });
    if (this.output !== out) return;
    // A rest may have begun meanwhile. Its stop comes after this pulse, and says how that went.
    if (!taken && out.playing) return this.finish(out, 'send_failed', NOT_TAKEN);
    this.plan(out, renewAt);
    if (!out.playing) return;
    this.shown = { ...this.shown, acknowledgedLevel: intensity, lastAckAt: Date.now() };
    this.tell();
  }

  /** The vibration before a shock and, after a moment, the shock. Whoever lets go meanwhile sends none. */
  private async forewarn(out: Output, intensity: number, now: number) {
    // It is short and ends by itself, so a rest has nothing to stop.
    Object.assign(out, { playing: null, sentAt: now, sent: true, warning: true });
    this.shown = { ...this.shown, mode: 'shock', requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: false };
    this.tell();
    const taken = await this.order({ type: 'pulse', mode: 'vibrate', intensity, ms: WARNING.durationMs, at: now });
    if (this.output !== out) return;
    if (!taken) return this.finish(out, 'send_failed', NOT_TAKEN);
    out.warned = true;
    out.clearUntil = Date.now() + WARNING.leadMs + ONE_SHOCK_MS;
    await wait(WARNING.leadMs);
    // The time that was asked for does not count the warning.
    if (out.endsAt !== null) out.endsAt += Date.now() - now;
    if (this.output === out) return this.pulse(out);
  }

  /** Sets when `out` sends next: at `renewAt`, or sooner when what was asked for is not what is playing or the finger went silent. */
  private plan(out: Output, renewAt: number) {
    const { playing, level, mode } = out;
    const same = level === 0 || (playing?.level === level && playing.mode === mode);
    out.renewAt = renewAt;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.pulse(out), Math.min(same ? renewAt : Math.min(renewAt, out.sentAt + CABLE_TIMING[this.view.kind].changeMs), out.heartbeatAt + HEARTBEAT_MS) - Date.now());
  }

  /** Quiets the device and keeps the output, so the next level goes on with it. */
  private async rest(out: Output) {
    if (!out.playing) return;
    out.playing = null;
    if (!(await this.halt()) && this.output === out) this.finish(out, 'stop_failed', NOT_TAKEN);
  }

  /** Takes the output off, so that nothing more is sent for it. */
  private take() {
    const out = this.output;
    this.output = null;
    clearTimeout(this.timer);
    if (out) this.demo?.ended();
    return out;
  }
  /** Ends `out` under the finger: time is up, it is no longer allowed, the finger went silent, or a pulse failed. */
  private finish(out: Output, error?: string, detail?: string) {
    this.take();
    this.mustLift = true;
    if (error) this.push({ type: 'error', error, ...(detail && { detail }) });
    if (out.sent) void this.halt();
    else this.tell();
  }

  /** Tells the hub to stop, now and again until it says so. The app lets no pulse from before go after it. */
  private async halt(): Promise<boolean> {
    const previous = this.stopping;
    const run = (async () => {
      let taken = await this.order({ type: 'stop' });
      for (const ms of STOP_RETRY_MS) {
        if (taken) break;
        await wait(ms);
        taken = await this.order({ type: 'stop' });
      }
      await previous;
      return taken;
    })();
    this.stopping = run;
    const taken = await run;
    if (this.stopping === run) this.stopping = null;
    this.shown = { mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: taken ? Date.now() : this.shown.lastAckAt, stopUnconfirmed: !taken };
    this.tell();
    return taken;
  }

  /** Whether the hub took it. */
  private order(order: Unnumbered<CableOrder>): Promise<boolean> {
    const n = ++this.orders;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(n, false), ANSWER_MS);
      this.unanswered.set(n, (ok) => (clearTimeout(timer), resolve(ok)));
      this.hub.postMessage(JSON.stringify({ device: this.view.id, order: { ...order, n } }));
    });
  }
  answer(n: number, ok: boolean) {
    this.unanswered.get(n)?.(ok);
    this.unanswered.delete(n);
  }

  private frame(): StateFrame {
    return { type: 'state', simulated: !!this.demo, ...this.shown, busy: false, warning: this.output?.warning ?? false, way: this.demo ? null : this.shown.mode && 'usb' };
  }
  private tell() {
    this.push(this.frame());
  }
  /** Never inside the call that asked, as over a socket. */
  private push(frame: LiveFrame) {
    const { link } = this;
    queueMicrotask(() => this.link === link && link?.onFrame(frame));
  }
}
