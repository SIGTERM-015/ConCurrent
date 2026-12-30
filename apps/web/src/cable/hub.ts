// The hub at the other end of a USB cable, with PiShock or with OpenShock. What it says comes in through `heard`,
// and what it is told goes out through `write`. The timers of a hidden tab are late, so every order also looks at the clock.
//
// What a hub prints has Wi-Fi names, passwords and keys in it. What is not read here is dropped: it never goes to the
// console, to an error, to the page, to storage or to the server.
import { CABLE_TIMING, type CableOrder, type DriverKind, type ShockerModel } from '@concurrent/core';
import { z } from 'zod';

type HubName = 'Next' | 'Lite' | 'Hub';
/** `paused` is the pause of PiShock, not the one of ConCurrent. A hub with OpenShock does not know which shockers it has. */
export type HubInfo =
  | { firmware: 'pishock'; name: HubName; shockers: ReadonlyArray<{ id: number; paused: boolean }> }
  | { firmware: 'openshock'; name: HubName };
/** How an order names its shocker. With OpenShock it needs the model too. */
export type Target = { shocker: number; model?: ShockerModel | undefined };
export type Pulse = Pick<Extract<CableOrder, { type: 'pulse' }>, 'mode' | 'intensity' | 'ms'>;
type Done = (taken: boolean) => void;
/** `since` is when a pulse came, and then when any order went to the hub. */
type Order = { to: Target; line: string; stop: boolean; since: number; done: Done[] };

/** No pulse is longer, whatever the firmware. */
const PULSE_MS = CABLE_TIMING.pishock.pulseMs;
/** A hub that takes longer for one order is not there. */
const TAKEN_MS = 1000;
const INFO = 'TERMINALINFO: ';
const TAKEN = 'Received JSON: ';
/** OpenShock answers every command like this, also one that it does not know. */
const SYSTEM = '$SYS$|';
/** It says its board when it starts, and when it is asked for its version. */
const BOARD = /^\s*Board:\s+(\S+)/;
const BOARDS: Record<string, HubName> = { 'Pishock-2023': 'Next', 'Pishock-Lite-2021': 'Lite' };
/** Only a radio that is on says this: once when it starts, and each time it has nothing left to send. Letters get lost. */
const RADIO = /Transmitter loop starting|Transmitter task going|task going sleepy/;
/** The first lines of any start. One of them is enough, because letters get lost. */
const START = /(rst|boot|load):0x|entry 0x/;
const LONGEST_LINE = 16_384;

const PIN = /^-?\d+$/, YES_NO = /^(true|false)$/;
/** What a hub with OpenShock is asked about itself, by the name that its answer has, and what that looks like. */
const ASKS = {
  RmtPin: ['$rftxpin', PIN],
  KeepAlive: ['$keepalive', YES_NO],
  EStopEnabled: ['$estop enabled', YES_NO],
  EStopPin: ['$estop pin', PIN],
  Hostname: ['$hostname', /./],
  // It says the name of the network too, which is dropped.
  'WiFiInfo|Connected': ['$sysinfo', YES_NO],
  // With their passwords, which a hub has to be given back with every change. Only src/cable/wifi.ts asks, and shows none.
  Networks: ['$networks', /^\[.*\]$/],
} as const;
export type Asked = keyof typeof ASKS;
const RESPONSE = SYSTEM + 'Response|';
const SAYS_MS = 1000;
const MOST_ASKS = 5;
/** To hear its settings, in pieces, and write them down. */
const SAVES_MS = 10_000;

const InfoSchema = z.object({
  type: z.int(),
  connected: z.boolean().optional(),
  shockers: z.array(z.object({ id: z.int(), paused: z.boolean().default(false) })),
});

const LINES: Record<DriverKind, { pulse(to: Target, pulse: Pulse): string; stop(to: Target): string }> = {
  pishock: {
    pulse: ({ shocker }, { mode, intensity, ms }) => operate({ id: shocker, op: mode === 'sound' ? 'beep' : mode, duration: ms, intensity }),
    stop: ({ shocker }) => operate({ id: shocker, op: 'end', duration: 0 }),
  },
  // All five fields always, also for a stop.
  openshock: {
    pulse: ({ shocker, model }, { mode, intensity, ms }) => transmit({ model, id: shocker, type: mode, intensity, durationMs: ms }),
    stop: ({ shocker, model }) => transmit({ model, id: shocker, type: 'stop', intensity: 0, durationMs: CABLE_TIMING.openshock.minMs }),
  },
};
const operate = (value: object) => JSON.stringify({ cmd: 'operate', value });
const transmit = (value: object) => '$rftransmit ' + JSON.stringify(value);

const nameOf = ({ shocker, model }: Target) => `${model ?? ''} ${shocker}`;

/**
 * It gets one order at a time, and has taken it when it says so. A hub with PiShock says what it has a second after it
 * starts, and turns its radio on much later, after the Wi-Fi and PiShock. An order that comes in between makes it start
 * again, or runs late. So nothing is sent before it is `ready`.
 */
export class Hub {
  info: HubInfo | null = null;
  /** When the last pulse came. */
  pulsedAt = -Infinity;
  private radio = false;
  private text = '';
  private busy: Order | null = null;
  /** What waits, by shocker. */
  private readonly stops = new Map<string, Order>();
  private readonly pulses = new Map<string, Order>();
  /** The shockers that took no stop after their last pulse, and what stops each. */
  private readonly playing = new Map<string, { to: Target; stop: string }>();
  /** Who waits for what it says of itself. */
  private readonly asked = new Map<Asked, (value: string | null) => void>();
  /** Who waits for it to take its settings. */
  private saves: ((taken: boolean) => void) | null = null;

  constructor(
    private readonly write: (line: string) => void,
    /** What it has, or null when it is not there any more. Also when it gets `ready`. */
    private readonly onChange: (info: HubInfo | null) => void,
  ) {}

  /** It takes orders. */
  get ready() {
    return this.radio && this.info !== null;
  }
  /** Whether it can reach this shocker. */
  has({ shocker, model }: Target) {
    if (!this.info) return false;
    return this.info.firmware === 'openshock' ? model !== undefined : model === undefined && this.info.shockers.some(({ id }) => id === shocker);
  }

  /** What it is and what it has. One with OpenShock does not know this command, and by that it is known. Only then is it asked for more. */
  ask() {
    this.write('{"cmd":"info"}');
  }

  /** The newest pulse of a shocker takes the place of the one that waits, which counts as taken. */
  pulse(to: Target, pulse: Pulse, done: Done) {
    this.expire();
    this.pulsedAt = performance.now();
    const { info } = this;
    if (!info || !this.ready || !this.has(to)) return done(false);
    if (pulse.ms < CABLE_TIMING[info.firmware].minMs) return done(false);
    if (info.firmware === 'pishock' && info.shockers.some(({ id, paused }) => paused && id === to.shocker)) {
      // It may not be any more.
      this.ask();
      return done(false);
    }
    const name = nameOf(to);
    const order: Order = { to, line: LINES[info.firmware].pulse(to, { ...pulse, ms: Math.min(PULSE_MS, pulse.ms) }), stop: false, since: performance.now(), done: [done] };
    const replaced = this.pulses.get(name);
    this.pulses.set(name, order);
    if (replaced) settle(replaced, true);
    this.next();
    if (this.pulses.get(name) === order) setTimeout(() => this.pulses.get(name) === order && this.drop(name, order), PULSE_MS);
  }
  /** It waited for too long: by then the finger is somewhere else. */
  private drop(name: string, order: Order) {
    this.pulses.delete(name);
    settle(order, false);
  }
  private expire() {
    if (this.busy && performance.now() - this.busy.since >= TAKEN_MS) this.lost();
  }

  /** It goes before every pulse that waits, and throws away the one of its shocker. */
  stop(to: Target, done: Done) {
    this.expire();
    if (!this.info || !this.ready || !this.has(to)) return done(false);
    const name = nameOf(to);
    const thrown = this.pulses.get(name);
    this.pulses.delete(name);
    if (thrown) settle(thrown, true);
    const waiting = this.stops.get(name);
    if (waiting) waiting.done.push(done);
    else this.stops.set(name, { to, line: LINES[this.info.firmware].stop(to), stop: true, since: 0, done: [done] });
    this.next();
  }

  /** The port closes: whatever is still on is stopped without waiting for its turn, unless its stop is on its way. */
  quit() {
    for (const { stop } of this.playing.values()) if (this.busy?.line !== stop) this.write(stop);
    this.playing.clear();
    this.radio = false;
  }

  /** What a hub with OpenShock says of itself. Null when it does not. Letters get lost, so it has to say the same twice in a row. */
  async says(what: Asked): Promise<string | null> {
    let before: string | null = null;
    for (let n = 0; n < MOST_ASKS && this.info?.firmware === 'openshock'; n++) {
      const now = await this.once(what);
      if (now !== null && now === before) return now;
      before = now;
    }
    return null;
  }
  private once(what: Asked) {
    return new Promise<string | null>((resolve) => {
      const done = (value: string | null) => {
        clearTimeout(timer);
        this.asked.delete(what);
        resolve(value);
      };
      const timer = setTimeout(() => done(null), SAYS_MS);
      this.asked.set(what, done);
      this.write(ASKS[what][0]);
    });
  }

  /**
   * Gives one with OpenShock other settings, with which it starts again. False when it did not say that it took them. Either
   * way it has to say again who it is before it gets anything else.
   */
  async set(settings: string): Promise<boolean> {
    if (this.info?.firmware !== 'openshock') return false;
    // What is on ends first, and nothing else goes to it until it has started again.
    this.quit();
    this.refuse();
    this.onChange(this.info);
    return new Promise<boolean>((resolve) => {
      const done = (taken: boolean) => {
        clearTimeout(timer);
        this.saves = null;
        this.lost();
        resolve(taken);
      };
      const timer = setTimeout(() => done(false), SAVES_MS);
      this.saves = done;
      this.write('$jsonconfig ' + settings);
    });
  }

  private next() {
    const { info } = this;
    if (this.busy || !info) return;
    const now = performance.now();
    for (const [name, order] of [...this.pulses]) if (now - order.since >= PULSE_MS) this.drop(name, order);
    const [first] = this.stops.size ? this.stops : this.pulses;
    if (!first) return;
    const [name, order] = first;
    (order.stop ? this.stops : this.pulses).delete(name);
    this.busy = order;
    order.since = now;
    if (order.stop) order.done.unshift((taken) => taken && this.playing.delete(name));
    else this.playing.set(name, { to: order.to, stop: LINES[info.firmware].stop(order.to) });
    setTimeout(() => this.busy === order && this.lost(), TAKEN_MS);
    this.write(order.line);
  }
  private answered(taken: boolean) {
    const order = this.busy;
    if (!order) return;
    this.busy = null;
    settle(order, taken);
    this.next();
  }

  heard(bytes: Uint8Array) {
    for (const byte of bytes) {
      if (byte !== 10 && byte !== 13) {
        if (this.text.length < LONGEST_LINE) this.text += String.fromCharCode(byte);
      } else if (this.text) {
        const line = this.text;
        this.text = '';
        this.line(line);
      }
    }
  }

  private line(line: string) {
    const info = line.indexOf(INFO), board = BOARD.exec(line)?.[1];
    if (info >= 0) this.read(line.slice(info + INFO.length));
    // Its radio is on before its Wi-Fi, and an order that comes too early is only refused.
    else if (board) this.known({ firmware: 'openshock', name: BOARDS[board] ?? 'Hub' }, true);
    else if (line.includes(SYSTEM)) {
      // Also a late answer to an order from before it was gone. The sooner it is known again, the sooner it is stopped.
      if (!this.info) this.write('$version');
      else if (line.includes(RESPONSE)) this.said(line.slice(line.indexOf(RESPONSE) + RESPONSE.length));
      else if (line.includes(SYSTEM + 'Success|Saved config')) this.saves?.(true);
      else if (line.includes(SYSTEM + 'Error|Failed to save config')) this.saves?.(false);
      else if (line.includes(SYSTEM + 'Success|Command sent')) this.answered(true);
      // The question for PiShock is no order, and its answer can come after one went.
      else if (line.includes(SYSTEM + 'Error|') && !line.includes('|Command "{')) this.answered(false);
    } else if (line.includes(TAKEN)) {
      if (line.includes('"operate"')) this.answered(true);
    } else if (START.test(line)) {
      // It does that with settings that it took, and what it said of them may have got lost.
      this.saves?.(true);
      this.lost();
      this.playing.clear();
    } else if (RADIO.test(line)) {
      if (this.info) return this.known(this.info, true);
      this.radio = true;
      this.ask();
    }
  }

  /** Only what was asked for. The rest is dropped. */
  private said(text: string) {
    for (const [what, answer] of [...this.asked]) {
      const value = text.startsWith(what + '|') && text.slice(what.length + 1).trim();
      if (value && ASKS[what][1].test(value)) answer(value);
    }
  }

  private read(json: string) {
    let said: unknown;
    try {
      said = JSON.parse(json);
    } catch {
      // Its message has the line in it.
      return;
    }
    const { success, data } = InfoSchema.safeParse(said);
    if (!success) return;
    const name = data.type === 3 ? 'Next' : data.type === 4 ? 'Lite' : 'Hub';
    // One that is connected got past its radio, maybe before this page was there to hear it.
    this.known({ firmware: 'pishock', name, shockers: data.shockers }, this.radio || data.connected === true);
  }

  private known(has: HubInfo, on: boolean) {
    const was = this.ready;
    if (on === this.radio && JSON.stringify(has) === JSON.stringify(this.info)) return;
    this.info = has;
    this.radio = on;
    for (const [name, order] of [...this.pulses])
      if (!this.has(order.to)) {
        this.pulses.delete(name);
        settle(order, false);
      }
    // It stopped answering for a while, and may still have played what it had.
    if (!was) for (const { to } of [...this.playing.values()]) this.stop(to, () => {});
    this.onChange(has);
  }

  /** The hub restarted, does not answer or went away. Whatever was on ends by itself, in a pulse. One that does not answer may have restarted too. */
  lost() {
    this.text = '';
    this.radio = false;
    this.saves?.(false);
    for (const answer of [...this.asked.values()]) answer(null);
    if (!this.info) return;
    this.info = null;
    this.refuse();
    this.onChange(null);
  }
  /** The orders that did not get there. */
  private refuse() {
    const open = [...(this.busy ? [this.busy] : []), ...this.stops.values(), ...this.pulses.values()];
    this.busy = null;
    this.stops.clear();
    this.pulses.clear();
    for (const order of open) settle(order, false);
  }
}

const settle = ({ done }: Order, taken: boolean) => done.forEach((tell) => tell(taken));
