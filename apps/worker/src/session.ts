import { DurableObject } from 'cloudflare:workers';
import {
  CableAnswerSchema,
  CableClockQuestionSchema,
  checkCommand,
  CLOSE_DENIED,
  CLOSE_EXPIRED,
  endOf,
  HEARTBEAT_MS,
  LiveMessageSchema,
  longestMs,
  MAX_WARN,
  ONE_SHOCK_MS,
  STOP_RETRY_MS,
  WARNING,
  warningLevel,
  type CableClock,
  type CableRadio,
  type Command,
  type DriverCommand,
  type DriverKind,
  type DriverResult,
  type LiveFrame,
  type Radio,
  type StateFrame,
  type Way,
} from '@concurrent/core';
import { access, canView, readAccess, type Access, type Env } from './access';
import { createVerifier, type Actor } from './auth';
import { Budget } from './budget';
import type { SendFailure, SendResult } from '@concurrent/drivers';
import { CABLE, Cables, phoneOn, type Phone } from './cable';
import { namesOf, withHash, withHashes } from './codes';
import { driverOf, unreadable, waysOf, type AccountLane, type Failure, type Lane, type Ways } from './connections';
import { History, who, type Client, type Use } from './history';
import { Allowance, type Debt } from './limits';
import { TOKEN_PREFIX, verifyIntegration } from './oauth';
import { phonesOf, wake } from './push';
import { simulator } from './simulator';
import { courseOf, isSimulated, linkOf, pick, steer, type Choice, type Course } from './ways';

/**
 * Kept on each live socket. `pressing` is whether the last thing heard was a hold. When output is cut under
 * someone's finger, `mustLift` makes them lift before they can hold again.
 */
type Attachment = Client & { socket: string; pressing: boolean; mustLift: boolean; page?: string };

/** One continuous output, delivered as a chain of short pulses. */
type Output = {
  client: Client;
  mode: DriverCommand['mode'];
  /** The level asked for. At 0 the output rests: the device is quiet, and heartbeats and limits go on. */
  intensity: number;
  /** The vibration before a shock that whoever sends it chose. */
  warn: number | undefined;
  startedAt: number;
  /** The clock starts with the first pulse, not while waiting for a stop or the database. */
  askedAt: number;
  course: Course;
  endsAt: number;
  heartbeatAt: number;
  /** When the next pulse is due. Infinity while one is being sent. */
  nextAt: number;
  /** Whether anything went to the provider. Then ending this output must tell it to stop. */
  sent: boolean;
  /** What the last pulse carried, before limits, and when it ends by itself. Null while the device is quiet. */
  playing: (Pick<DriverCommand, 'mode' | 'intensity'> & { until: number }) | null;
  /** When the last pulse left. */
  sentAt: number;
  /** From the first try of the warning of a shock until the shock, when that try was. */
  warning: number | null;
  /** The warning that arrived, until something else goes. */
  warned: { at: number; intensity: number; spaceId: string } | null;
  /** Until then a shock belongs to the one before, or to its warning, and needs no other. */
  clearUntil: number;
  /** What the history says of it now. Null until something reached the device. */
  use: Use | null;
  /** What sent the last pulse, and everything that sent one. Lost in a restart. */
  lane?: Lane;
  used?: Set<Lane>;
  /** Done when the rows of its uses are written. Lost in a restart. */
  logged?: Promise<void>;
};
/** A start waiting for its permission check. Removing it from `starting` cancels it. */
type Start = { client: Client; mode: DriverCommand['mode']; intensity: number; durationMs: number; warn?: number } & Choice;
/** What the next pulse is checked against, read from the database at `at` for this actor. Another `turn` means that something changed since. */
type Known = { actor: Actor; turn: number; at: number; read: Promise<[() => Access | null, Ways]> };
type Saved = {
  output: Output | null;
  shown: Omit<StateFrame, 'type' | 'simulated' | 'busy' | 'warning'>;
  /** The way of the last pulse, until a stop is confirmed. */
  last: Way | null;
  lastCommandAt: number | null;
  simulated: boolean;
};
export type Reply = { ok: true; state: StateFrame } | ({ ok: false } & Failure);

const NEVER = Number.MAX_SAFE_INTEGER;
/** The tag of the sockets of people. The phone with the hub on its cable has another. */
const LIVE = 'live';
const FALLBACK_ALARM_MS = 5000;
/** The connection to PiShock closes after 30 s without use. */
const NUDGE_EVERY_MS = 20_000;
/** Staying awake is billed, and people forget to say that they took it off. This long after the last use it ends. */
const AWAKE_MS = 12 * 3_600_000;
/** How long an order waits to hear whether the hub is there. */
const LOOK_MS = 600;
/** How long it holds that a hub is there. That it is not is asked again with every order. */
const THERE_MS = 20_000;
/** How long before a pulse its permission and its ways are read, so that it does not wait for the database. */
const AHEAD_MS = 500;
/** What was read longer ago is read again when its pulse begins, whatever held it up. */
const FRESH_MS = 1000;
/** For how long a stop that was confirmed can answer the ones that somebody goes on sending. */
const CONFIRMED_MS = 10_000;
/** Who counts as one for the warnings and for what has a limit. A public link is one, whoever opens it, so there are never more than the owner made. */
const countedAs = (client: Client) => (client.actor.kind === 'guest' ? 'guest:' + namesOf(client.actor)[0] : who(client));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The only path from a command to a device.
 *
 * Handlers interleave at every await, on purpose: a stop must never queue behind work that is waiting for the
 * database or a provider. So `output` is replaced synchronously, and code that resumes after an await checks
 * that it still owns `output` before it sends anything.
 */
export class DeviceSession extends DurableObject<Env> {
  private output: Output | null = null;
  private shown: Saved['shown'] = {
    mode: null,
    requestedLevel: 0,
    acknowledgedLevel: 0,
    lastAckAt: null,
    stopUnconfirmed: false,
    way: null,
  };
  private last: Saved['last'] = null;
  private lastCommandAt: number | null = null;
  /** When each person last sent a shock that had a warning. */
  private warned = new Map<string, number>();
  private simulated = true;
  /** What was running before a restart. It is ended, not taken up again. */
  private interrupted: Output | null = null;
  private readonly starting = new Set<Start>();
  /** The pulse that is on its way. */
  private sending: { lane: Lane; result: Promise<SendResult> } | null = null;
  private stopping: Promise<DriverResult> | null = null;
  /** Kept between outputs, with its connection to the provider. */
  private hardware: AccountLane | null = null;
  /** What the device felt, for its owner. */
  private readonly history = new History(this.env, (work) => this.ctx.waitUntil(work), () => this.simulated);
  private readonly budget = new Budget(async (quota, requests, inUse) => {
    const { ACCOUNTS } = this.env;
    return ACCOUNTS.get(ACCOUNTS.idFromName(quota)).spend(this.ctx.id.toString(), requests, inUse);
  });
  private readonly cables = new Cables(this.ctx, (phone) => this.ctx.waitUntil(this.unplug(phone, 1011, 'No answer')));
  /** The ways to the hub when they were last read. */
  private lanes: Lane[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** What was read for the next pulse, and the timer that reads it. */
  private ahead: Known | null = null;
  private reader: ReturnType<typeof setTimeout> | undefined;
  /** Grows with every change of who may do what here, and of the ways. */
  private turn = 0;
  /** When the last stop was confirmed. Null once anything goes out, and when there is a way that it did not go to. */
  private confirmedAt: number | null = null;
  /** What the ways lead to, as they were last read. */
  private links = '';
  /** The last question to the provider whether the hub is there, and when people were told of the answer. */
  private looking: { asked: Promise<void>; told: Promise<void> } | null = null;
  /** The requests to the provider that each person makes without sending anything: stops of what is stopped already, and whether a hub that was gone is back. */
  private readonly idle = this.allowance('idle', 5, 10_000);
  /** The rows in the log of each person for what nobody felt. */
  private readonly rows = this.allowance('rows', 20, 60_000);
  /** Stops whose sender is still being checked. No pulse leaves meanwhile. */
  private readonly asked = new Set<Promise<unknown>>();
  /** People whose last stop was refused. Their stops no longer hold pulses back. */
  private readonly refused = new Set<string>();
  private readonly verify = createVerifier();
  /** When the pause of this device ends, to tell the phones that show it. */
  private pause: { device: string; until: number } | null = null;
  /** Set while the device is worn and its driver has something to keep awake. */
  private awake: { device: string; since: number } | null = null;
  private nudgeAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const [saved, pause, awake, warned, idle, rows] = await Promise.all([
        ctx.storage.get<Saved>('state'),
        ctx.storage.get<typeof this.pause>('pause'),
        ctx.storage.get<typeof this.awake>('awake'),
        ctx.storage.get<typeof this.warned>('warned'),
        ctx.storage.get<Map<string, Debt>>('idle'),
        ctx.storage.get<Map<string, Debt>>('rows'),
      ]);
      this.idle.restore(idle && (await withHashes(env, idle)));
      this.rows.restore(rows && (await withHashes(env, rows)));
      this.pause = pause ?? null;
      this.awake = awake ?? null;
      if (warned) this.warned = await withHashes(env, warned);
      if (saved) {
        ({ output: this.output, lastCommandAt: this.lastCommandAt, simulated: this.simulated } = saved);
        // What an earlier release saved has no way.
        this.shown = { ...this.shown, ...saved.shown };
        this.last = saved.last ?? null;
      }
      // Who was let in by an earlier release came without the hash of their link.
      for (const ws of ctx.getWebSockets(LIVE)) {
        const { actor } = this.attachment(ws);
        const now = await withHash(env, actor);
        if (now !== actor) this.mark(ws, { actor: now });
      }
      if (this.output) this.output.client.actor = await withHash(env, this.output.client.actor);
      if (!this.output) return;
      this.interrupted = this.output;
      // What last reached the device is not known for sure, so ending this always tells it to stop.
      // An earlier release saved no course.
      Object.assign(this.output, { nextAt: 0, sent: true, course: this.output.course ?? courseOf(null, {}) });
      await ctx.storage.setAlarm(Date.now()).catch((error) => console.error('alarm', error));
    });
  }

  // Commands

  /** For whoever comes from a Worker of the release before. Nothing waits for this before it counts: a stop must find every order that came first. */
  private async identify(client: Client) {
    client.actor = await withHash(this.env, client.actor);
  }

  async state(client: Client): Promise<Reply> {
    await this.identify(client);
    const permission = await access(this.env.DB, client.actor, client.device);
    if (!permission) return { ok: false, error: 'device_not_found' };
    if (!canView(permission)) return { ok: false, error: 'view_required' };
    await this.look(client.device).catch(() => {
      /* Keep the last known answer. */
    });
    return { ok: true, state: this.frame(client) };
  }

  async command(client: Client, command: Command): Promise<Reply> {
    if (command.mode === 'stop') return this.stopAll(client);
    const failure = await this.start({ client, ...command });
    return failure ? { ok: false, ...failure } : { ok: true, state: this.frame(client) };
  }

  /**
   * Stops everyone. A linked device is told to stop even when nothing seems to be running, because another app may be using it.
   * Only somebody who goes on stopping what is stopped already gets the confirmation that is there.
   */
  private async stopAll(client: Client): Promise<Reply> {
    // One promise for both: the pulses that wait for it go on after what comes next here, and not before.
    const asked = Promise.all([access(this.env.DB, client.actor, client.device).catch(() => undefined), this.identify(client)]).then(([permission]) => permission);
    if (!this.refused.has(who(client))) this.asked.add(asked);
    const permission = await asked;
    this.asked.delete(asked);
    if (permission === null) {
      this.refused.add(who(client));
      return { ok: false, error: 'device_not_found' };
    }
    // The token was good. When the database cannot say more, stopping is the safe answer.
    if (permission) {
      const check = checkCommand(permission, { mode: 'stop' }, Date.now(), null);
      if (!check.allowed) {
        this.refused.add(who(client));
        return { ok: false, error: check.reason };
      }
    }
    this.refused.delete(who(client));
    // Also while the one before is on its way: its answer comes after this was asked. After one that was not confirmed all of them go.
    const nothing = this.output === null;
    const repeated = this.isStill() || (this.stopping !== null && nothing && !this.shown.stopUnconfirmed);
    if (repeated && !this.idle.take('stop ' + countedAs(client))) {
      this.cancel();
      await this.stopping;
      if (this.isStill()) return { ok: true, state: this.frame(client) };
    }
    const stopped = await this.cut(client.device);
    const row = [client, permission?.spaceId ?? '', { mode: 'stop' }, stopped.ok ? 'stopped' : 'stop_failed'] as const;
    await (nothing ? this.logIdle(...row) : this.history.log(...row));
    await this.broadcast(client.device);
    return stopped.ok
      ? { ok: true, state: this.frame(client) }
      : { ok: false, error: 'stop_failed', detail: stopped.error };
  }

  /** Whether nothing runs, and that was confirmed a moment ago. A command that is still being checked sent nothing yet. */
  private isStill() {
    return !this.output && !this.shown.stopUnconfirmed && this.confirmedAt !== null && Date.now() - this.confirmedAt < CONFIRMED_MS;
  }
  private allowance(key: string, burst: number, everyMs: number) {
    // Forgetting it in a restart only means a few more, so no stop waits until it is on disk.
    return new Allowance(burst, everyMs, (used) => void this.ctx.storage.put(key, used, { allowUnconfirmed: true }).catch((error) => console.error(key, error)));
  }
  /** Writes what nobody felt: a command that came to nothing, or a stop with nothing to stop. Not all of them when somebody goes on and on. */
  private async logIdle(...row: Parameters<History['log']>) {
    if (this.rows.take(countedAs(row[0]))) await this.history.log(...row);
  }

  /**
   * Ends any output before the device goes away, or only its account. Then one that can go on over USB does. False when the
   * stop was not confirmed.
   */
  async release(device: string, leaving: 'device' | 'account' = 'device'): Promise<boolean> {
    if (leaving === 'account' && this.output) {
      const lanes = await this.connected(device).catch(() => []);
      const out = this.output;
      if (out && out !== this.interrupted && 'lane' in pick(out.course, lanes.filter(({ way }) => way === 'usb'))) return true;
    }
    this.starting.clear();
    if (!this.output && !this.shown.stopUnconfirmed) return (await this.stopping)?.ok ?? true;
    const stopped = await this.cut(device);
    await this.broadcast(device);
    return stopped.ok;
  }

  /**
   * After a link, a grant or a pause changed, the device was put on or taken off, or its hub went on or off a cable: ends an
   * output that is no longer allowed or has no way left, and lets it go on by another when its own was turned off, both
   * without waiting for its next pulse. Closes the sockets of people and phones that lost access, and tells the rest to read
   * the device again.
   */
  async refresh(device: string) {
    const out = this.output;
    // What was read for the next pulse may not be true any more.
    this.turn++;
    if (out && this.ahead) this.know(out);
    // Only the ones that are here before the database is read. A later one may have a newer key than the answer.
    const phones = this.ctx.getWebSockets(CABLE);
    const [permission, ways] = await Promise.all([
      out ? this.permissionOf(out.client).catch(() => undefined) : undefined,
      this.look(device).catch(() => undefined),
    ]);
    const lanes = ways && (await this.lanesOf(device, ways));
    if (out && this.output === out) {
      const { mode, intensity } = out;
      const check = permission && checkCommand(permission, { mode, intensity, durationMs: 1 }, Date.now(), null);
      const next = lanes && pick(out.course, this.hoped(lanes));
      // A way that is only out of reach is for the next pulse to find.
      const over = next && 'error' in next && next.error === 'cancelled';
      const error = permission === null ? 'device_not_found' : check && !check.allowed ? check.reason : over ? 'cancelled' : null;
      if (error) await this.finish(out, { error });
      // Or it may do less than what is playing, and the next pulse can be a second away.
      else if (permission && check?.allowed && out.playing && ((check.clamped as DriverCommand).intensity < this.shown.requestedLevel || this.endOf(out, permission) < out.playing.until)) this.hurry(out);
    }
    for (const ws of phones) {
      const { link, kind } = phoneOn(ws);
      // A phone that is still set up opens another.
      if (!ways) this.close(ws, 1011, 'State unavailable');
      else if (!ways.cables.includes(link)) {
        this.close(ws, CLOSE_DENIED, 'Access ended');
        this.cables.of(link, kind).drop(ws);
      } else {
        if (ways.radio) this.push(ws, { type: 'radio', ...ways.radio });
        this.push(ws, { type: 'access' });
      }
    }
    // After the phone, which stops the hub when its socket closes.
    const { way = null, link } = out?.lane ?? {};
    if (out && ways && way && (way === 'usb' ? !ways.cables.includes(link!) : ways.account?.link !== link)) this.hurry(out);
    this.tellAccess();
    await this.broadcast(device);
  }
  /** People read the device again. */
  private tellAccess() {
    for (const ws of this.ctx.getWebSockets(LIVE)) this.push(ws, { type: 'access' });
  }

  /** The hub of this server that the device is on came or went. What is running looks for another way without waiting for its next pulse. */
  async hubChanged(device: string, hub: string, online: boolean) {
    const { hardware, output } = this;
    if (hardware?.link.startsWith(hub + '/')) {
      hardware.found(online);
      if (!online && output?.lane === hardware) this.hurry(output);
    }
    if (online) this.confirmedAt = null;
    // It may have gone without hearing the last stop.
    if (online && this.shown.stopUnconfirmed) await this.release(device);
    this.tellAccess();
  }

  /**
   * Whether the hub behind the account `link` is on its network, as far as is known here. With `ask` it finds out, when that
   * is worth a request.
   */
  async reachable(client: Client, link: string, ask: boolean): Promise<boolean | null> {
    if (ask) {
      await Promise.all([this.connected(client.device), this.identify(client)]);
      await this.lookAs(client);
    }
    return this.hardware?.link === link ? this.hardware.said() : null;
  }

  /** Remembers when a pause ends. Nothing has to happen then for it to end, only to say so. */
  async pausedUntil(device: string, until: number | null) {
    if (until === (this.pause?.until ?? null)) return;
    this.pause = until === null ? null : { device, until };
    await this.ctx.storage.put('pause', this.pause);
    if (!this.output) await this.idleAlarm();
  }
  /** The alarm while nothing is running. */
  private idleAlarm() {
    const at = Math.min(this.pause?.until ?? Infinity, this.staysAwake() ? Math.max(this.nudgeAt, Date.now()) : Infinity);
    return at === Infinity ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(at);
  }

  /** The owner put it on or took it off. While it is on, the first command must not find anything asleep. */
  async worn(device: string, worn: boolean) {
    if (!worn && !this.awake) return;
    this.nudgeAt = 0;
    await this.keepAwake(worn ? device : null);
  }
  private async keepAwake(device: string | null) {
    this.awake = device === null ? null : { device, since: Date.now() };
    await this.ctx.storage.put('awake', this.awake);
    if (!this.output) await this.idleAlarm();
  }
  private staysAwake() {
    return this.awake !== null && Date.now() < Math.max(this.awake.since, this.lastCommandAt ?? 0) + AWAKE_MS;
  }
  private async nudge() {
    const { awake } = this;
    if (awake && this.staysAwake() && this.nudgeAt <= Date.now()) {
      this.nudgeAt = Date.now() + NUDGE_EVERY_MS;
      try {
        const lanes = await this.connected(awake.device);
        if (this.awake !== awake) return;
        if (!lanes.some((lane) => lane.keepAwake)) return await this.keepAwake(null);
        // The shocker only has to hear one of them. With USB there, the session may sleep in between.
        if (!this.output && !this.stopping) lanes.find(({ down }) => !down)?.keepAwake?.();
      } catch (error) {
        console.error('awake', error);
      }
    }
    if (!this.output) await this.idleAlarm();
  }

  /** Cancels every start received so far, and makes everyone lift. */
  private cancel() {
    this.starting.clear();
    for (const ws of this.ctx.getWebSockets(LIVE)) if (this.attachment(ws).pressing) this.mark(ws, { mustLift: true });
  }
  /** Cancels everything received so far, makes everyone lift, and stops the device. */
  private cut(device: string): Promise<DriverResult> {
    this.cancel();
    return this.halt(device, this.take());
  }

  private async start(start: Start): Promise<Failure | null> {
    const { client } = start;
    this.starting.add(start);
    let permission: Access | null;
    let ways: Ways;
    try {
      [permission, ways] = await Promise.all([this.permissionOf(client), this.look(client.device), this.identify(client)]);
    } catch {
      return { error: this.starting.delete(start) ? 'state_unavailable' : 'cancelled' };
    }
    if (!this.starting.delete(start)) return { error: 'cancelled' };
    if (!permission) return { error: 'device_not_found' };
    const now = Date.now();
    const { mode, intensity, durationMs } = start;
    const command = { mode, intensity, durationMs };
    const active = this.output;
    const mine = active !== null && who(active.client) === who(client);
    const check = checkCommand(permission, command, now, this.lastCommandAt);
    const refusal = !check.allowed ? check.reason : active && !mine && !permission.owner ? 'busy' : null;
    if (refusal) {
      await this.logIdle(client, permission.spaceId, command, refusal);
      return { error: refusal };
    }
    if (active) {
      if (active.client.socket !== client.socket) this.markSocket(active.client.socket, { mustLift: true });
      this.take();
      // The first pulse waits for this stop, so the two never cross.
      const ended = this.end(active);
      if (intensity === 0) await ended;
    }
    if (intensity === 0) return null;
    const out: Output = {
      client,
      mode,
      intensity,
      warn: start.warn,
      // Starting again from another tab does not restart the time a member has left.
      startedAt: mine ? active.startedAt : now,
      askedAt: now,
      course: courseOf(linkOf(ways), { way: start.way, failover: start.failover }),
      endsAt: Math.min(now + durationMs, NEVER),
      heartbeatAt: now,
      nextAt: 0,
      sent: false,
      playing: null,
      sentAt: 0,
      warning: null,
      warned: null,
      clearUntil: 0,
      use: null,
    };
    this.output = out;
    this.lastCommandAt = now;
    const failure = await this.pulse(out);
    // Devices start as worn, without anyone saying it.
    if (this.output === out && !this.awake && this.lanes.some((lane) => lane.keepAwake)) {
      this.nudgeAt = Date.now() + NUDGE_EVERY_MS;
      await this.keepAwake(client.device).catch((error) => console.error('awake', error));
    }
    if (failure && !out.use) await this.logIdle(client, permission.spaceId, check.allowed ? check.clamped : command, failure.error);
    await out.logged;
    return failure;
  }

  // Output

  private async look(device: string) {
    return this.learn(await waysOf(this.env.DB, device));
  }
  private learn(ways: Ways) {
    const links = [...ways.cables, ways.account?.link].join();
    if (links !== this.links) this.confirmedAt = null;
    this.links = links;
    this.simulated = isSimulated(ways);
    this.cables.keys = ways.cables;
    return ways;
  }
  /** The ways to the hub, USB first, or else the simulator. */
  private async connected(device: string) {
    return this.lanesOf(device, await this.look(device));
  }
  private async lanesOf(device: string, { kind, account }: Ways) {
    const cable = this.cables.latest(kind);
    const lanes: Lane[] = cable ? [cable] : [];
    if (account) lanes.push(await this.accountOf(device, account).catch(() => unreadable(kind, account)));
    else this.hardware = null;
    return (this.lanes = lanes.length ? lanes : [simulator(kind)]);
  }
  private async accountOf(device: string, account: NonNullable<Ways['account']>) {
    const found = await driverOf(this.env, device, account, this.hardware);
    const kept = this.hardware;
    // Two calls at once must end up with one driver, and one connection.
    if (kept?.link === found.link && kept.sealedAccount === found.sealedAccount) return kept;
    return (this.hardware = found);
  }

  /** `lanes` as if the hub was on its network, for when what is known of that may be old. */
  private hoped(lanes: Lane[]) {
    return lanes.map((lane) => (lane === this.hardware ? { way: lane.way, link: lane.link, down: null } : lane));
  }
  /**
   * Finds out whether the hub is on its network, when the next pulse of `out` would go there. It waits a moment for the
   * answer when it may change something: the hub was not there the last time, or there is another way and this is the first pulse.
   */
  private async reach(out: Output, lanes: Lane[]) {
    const { hardware } = this;
    const next = pick(out.course, this.hoped(lanes));
    if (!hardware || !lanes.includes(hardware) || !('lane' in next) || next.lane.link !== hardware.link) return lanes;
    const looked = this.lookFor(hardware);
    const another = !out.used?.has(hardware) && lanes.some((lane) => lane !== hardware && !lane.down && !out.course.failed.includes(lane.way!));
    if (looked && (hardware.down || another)) await Promise.race([looked, wait(LOOK_MS)]);
    return lanes;
  }
  private lookFor(hardware: AccountLane) {
    const { down } = hardware;
    const said = hardware.said();
    // While it is there, new levels go first. The devices of one account ask less often each, so all of them ask as often as one.
    if (!down && this.budget.roomAt(hardware) > Date.now()) return;
    const looking = hardware.look(THERE_MS * (1 + this.budget.others(hardware)));
    if (!looking) return;
    // Whoever asks meanwhile waits for the same answer.
    if (looking === this.looking?.asked) return this.looking.told;
    // It takes two requests, and they count for the provider like any other.
    this.budget.spend(hardware, 2, this.output?.lane === hardware);
    const told = looking.then(
      () => {
        // The list of devices said something else until now.
        if (hardware.down ? said !== false : down) this.tellAccess();
      },
      () => undefined,
    );
    this.looking = { asked: looking, told };
    return told;
  }
  /** For somebody who only looks. One that is gone is not asked for as often as they want. */
  private async lookAs(client: Client) {
    const { hardware } = this;
    if (hardware && (!hardware.down || this.idle.take('look ' + countedAs(client)))) await this.lookFor(hardware);
  }

  /** What `out` is checked against: what was read for its next pulse while that is good, or else as it is now. */
  private know({ client }: Output): Known {
    const { ahead } = this;
    if (ahead && this.isCurrent(ahead, client) && Date.now() - ahead.at < FRESH_MS) return ahead;
    const known: Known = { actor: client.actor, turn: this.turn, at: Date.now(), read: Promise.all([this.standingOf(client), waysOf(this.env.DB, client.device)]) };
    // One that fails too early is not the answer for the pulse.
    known.read.catch(() => {
      if (this.ahead === known) this.ahead = null;
    });
    return (this.ahead = known);
  }
  /** False when something changed since, or when they have a newer token. */
  private isCurrent({ turn, actor }: Known, client: Client) {
    return turn === this.turn && actor === client.actor;
  }

  /** Sets when `out` sends next: at `renewAt`, or sooner when what was asked for is not what is playing. */
  private plan(out: Output, renewAt: number) {
    const { playing, lane } = out;
    out.nextAt = renewAt;
    if (lane && out.intensity > 0 && (playing?.intensity !== out.intensity || playing.mode !== out.mode)) {
      const soonest = Math.max(out.sentAt + lane.timing.changeMs, this.budget.roomAt(lane));
      out.nextAt = playing ? Math.min(renewAt, soonest) : soonest;
    }
    clearTimeout(this.reader);
    this.reader = setTimeout(() => {
      if (this.output === out) this.know(out);
    }, out.nextAt - AHEAD_MS - Date.now());
    // The alarm does the same if this timer is lost or late.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.output === out) this.alarm().catch((error) => console.error('timer', error));
    }, out.nextAt - Date.now());
  }

  /** Its way is gone, so the next pulse does not wait. One that is being checked or sent finds out by itself. */
  private hurry(out: Output) {
    if (this.output === out && out.nextAt !== Infinity) this.plan(out, Date.now());
  }

  /** Quiets the device and keeps the output, so the next level goes on with it. */
  private async rest(out: Output) {
    out.intensity = 0;
    if (!out.playing) return;
    out.playing = null;
    const stopped = await this.halt(out.client.device, out);
    if (stopped.ok) await this.broadcast(out.client.device);
    else if (this.output === out) await this.finish(out, { error: 'stop_failed', ...(stopped.error && { detail: stopped.error }) });
  }

  /** Sends the next pulse of `out`, after checking again that it is still allowed. At rest it only checks. */
  private async pulse(out: Output): Promise<Failure | null> {
    const { client, course } = out;
    out.nextAt = Infinity;
    while (this.stopping) await this.stopping;
    const likely = pick(course, this.lanes);
    if ('lane' in likely && !out.used?.has(likely.lane)) await wait(this.budget.roomAt(likely.lane) - Date.now());
    let permission: Access | null;
    let lanes: Lane[];
    // Another turn when something changed meanwhile.
    while (true) {
      const known = this.know(out);
      let standing: () => Access | null;
      let ways: Ways;
      try {
        [standing, ways] = await known.read;
        if (this.output !== out) return { error: 'cancelled' };
        if (!this.isCurrent(known, client)) continue;
        lanes = await this.reach(out, await this.lanesOf(client.device, this.learn(ways)));
      } catch {
        return this.output === out ? this.finish(out, { error: 'credentials_unavailable' }) : { error: 'cancelled' };
      }
      for (const asked of this.asked) await asked;
      // A rest may have begun meanwhile.
      while (this.stopping) await this.stopping;
      if (this.output !== out) return { error: 'cancelled' };
      if (!this.isCurrent(known, client)) continue;
      // By the clock of now.
      permission = standing();
      break;
    }
    this.ahead = null;
    const now = Date.now();
    if (!permission) return this.finish(out, { error: 'device_not_found' });
    if (client.socket !== null && now - out.heartbeatAt >= HEARTBEAT_MS) return this.finish(out, { error: 'heartbeat_lost' });
    const { mode, intensity } = out;
    const check = checkCommand(permission, { mode, intensity, durationMs: 1 }, now, null);
    if (!check.allowed) return this.finish(out, { error: check.reason });
    const command = check.clamped as DriverCommand;
    const picked = pick(course, lanes);
    // Before anything counts as sent, so there may be nothing to stop.
    if (!('lane' in picked)) return this.finish(out, picked);
    const { lane, first } = picked;
    const { minMs, pulseMs, renewMs } = this.budget.timing(lane);
    if (!out.sent && intensity > 0) {
      out.endsAt = Math.min(out.endsAt + now - out.askedAt, NEVER);
      if (out.startedAt === out.askedAt) out.startedAt = now;
    }
    const shock = mode === 'shock' && intensity > 0;
    const { warning, warned } = out;
    out.warning = null;
    if (warning) {
      // The time that was asked for begins after the warning, also when it took more than one way to arrive.
      const waited = now - warning;
      out.endsAt = Math.min(out.endsAt + waited, NEVER);
      out.startedAt += waited;
    }
    if (warned && intensity > 0) {
      out.warned = null;
      if (shock && now < out.clearUntil) this.remember(client, now);
    }
    const left = this.endOf(out, permission) - now;
    if (left < minMs) {
      const { playing } = out;
      // Too short to send. What is playing ends by itself, or is stopped when the time is up.
      const goesOn = !course.failure && playing?.mode === mode && playing.intensity === intensity && now < playing.until;
      if (goesOn && left > 0) {
        this.plan(out, Math.min(playing.until, now + left));
        await this.keep();
        return null;
      }
      return this.finish(out, out.sent ? course.failure : { error: 'duration_too_short', detail: `${minMs} ms` });
    }
    if (intensity === 0) {
      this.plan(out, now + Math.min(renewMs, left));
      if (warning) this.shown = { ...this.shown, mode: null, way: null };
      await this.keep();
      if (warning) await this.broadcast(client.device);
      return null;
    }
    course.first = first;
    if (first !== lane.way && !course.failed.includes(first!)) course.failed.push(first!);
    if (shock) {
      const level = now < out.clearUntil ? null : warningLevel(permission, out.warn, now - (this.warned.get(countedAs(client)) ?? -Infinity));
      if (level !== null) return this.warn(out, lane, permission.spaceId, level, command.intensity, now);
      out.clearUntil = now + ONE_SHOCK_MS;
    }
    const durationMs = Math.min(pulseMs, left);
    out.playing = { mode, intensity, until: now + durationMs };
    out.sentAt = now;
    this.shown = { ...this.shown, mode, requestedLevel: command.intensity, stopUnconfirmed: false };
    if (warning) this.answer(out);
    const { spaceId } = permission;
    const sent = await this.transmit(out, lane, { ...command, durationMs }, () => this.history.note(out, spaceId, command, left));
    if (this.output !== out) return null;
    if (!sent.ok && out.playing) {
      // It goes on with this shock, however long the answer took, and that needs no other warning.
      if (shock) out.clearUntil = Date.now() + ONE_SHOCK_MS;
      return this.failed(out, lane, sent);
    }
    this.plan(out, now + Math.min(renewMs, left));
    // A rest began meanwhile, and its stop comes after this pulse.
    if (!out.playing) return null;
    this.shown = { ...this.shown, acknowledgedLevel: command.intensity, lastAckAt: Date.now() };
    try {
      await this.save();
    } catch {
      return this.output === out ? this.finish(out, { error: 'state_unavailable' }) : null;
    }
    await this.broadcast(client.device);
    return null;
  }

  /**
   * A way failed. The other one goes on when there is one, and only with the time that is left: nobody knows whether what
   * got no answer was felt. What somebody refused goes nowhere else.
   */
  private failed(out: Output, { way, link, kind }: Lane, { error: detail, refused }: SendFailure): Promise<Failure | null> {
    out.course.failure = { error: 'send_failed', detail };
    if (refused) return this.finish(out, out.course.failure);
    const cable = way === 'usb' ? this.cables.latest(kind) : undefined;
    // Another phone or computer has the hub, and that is still the same way.
    if (cable && cable.link !== link && !cable.down) return this.pulse(out);
    if (way) out.course.failed.push(way);
    const next = pick(out.course, this.hoped(this.lanes));
    return 'lane' in next ? this.pulse(out) : this.finish(out, next);
  }

  /** `felt` runs when it arrived, also when the output ended meanwhile, and before anyone who waits for `sending` goes on. */
  private async transmit(out: Output, lane: Lane, command: DriverCommand, felt: () => void): Promise<SendResult> {
    out.sent = true;
    out.lane = lane;
    (out.used ??= new Set()).add(lane);
    this.last = out.course.way = lane.way;
    this.confirmedAt = null;
    this.budget.spend(lane, 1, true);
    const result = lane
      .send(command)
      .catch((): SendResult => ({ ok: false, error: 'The provider did not answer', unsure: true }))
      .then((result) => {
        if (!result.ok) return result;
        felt();
        out.course.failure = null;
        if (this.output === out) this.shown = { ...this.shown, way: lane.way };
        return result;
      });
    const sending = { lane, result };
    this.sending = sending;
    const sent = await result;
    if (this.sending === sending) this.sending = null;
    return sent;
  }

  /**
   * Sends the vibration that goes before a shock and, after a moment, the shock. Whoever lets go or stops meanwhile
   * sends none, and without a warning that arrived there is none either.
   */
  private async warn(out: Output, lane: Lane, spaceId: string, level: number, shock: number, at: number): Promise<Failure | null> {
    const vibrate = (intensity: number) =>
      this.transmit(out, lane, { mode: 'vibrate', intensity, durationMs: WARNING.durationMs }, () => (out.warned = { at, intensity, spaceId }));
    // It is short and ends by itself, so a rest has nothing to stop.
    out.playing = null;
    out.sentAt = at;
    out.warning = at;
    this.shown = { ...this.shown, mode: 'shock', requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: false };
    this.answer(out);
    let sent = await vibrate(level);
    // The provider may have a lower limit of its own. The shock has to fit in it too.
    if (!sent.ok && !sent.unsure && lane.way === 'wifi' && level > shock && this.output === out) sent = await vibrate(shock);
    if (this.output !== out) return { error: 'cancelled' };
    // One that may have been felt is not repeated, and does not count as arrived.
    if (!sent.ok) return sent.unsure ? this.finish(out, { error: 'send_failed', detail: sent.error }) : this.failed(out, lane, sent);
    out.clearUntil = Date.now() + WARNING.leadMs + ONE_SHOCK_MS;
    this.ctx.waitUntil(Promise.all([this.keep(), this.broadcast(out.client.device)]));
    await wait(WARNING.leadMs);
    return this.output === out ? this.pulse(out) : { error: 'cancelled' };
  }

  /** This person had a warning before the shock that goes now. */
  private remember(client: Client, now: number) {
    for (const [person, at] of this.warned) if (now - at >= MAX_WARN * 1000) this.warned.delete(person);
    this.warned.set(countedAs(client), now);
    // Forgetting it in a restart only means one warning more.
    void this.ctx.storage.put('warned', this.warned).catch((error) => console.error('warned', error));
  }

  /** Tells whoever sends `out` how it goes, without waiting for the provider: they count the time of a tap from here. */
  private answer({ client }: Output) {
    const socket = this.socketOf(client.socket);
    if (socket) this.push(socket, this.frame(client));
  }

  private endOf(out: Output, permission: Access) {
    if (permission.owner) return out.endsAt;
    return Math.min(out.endsAt, out.startedAt + longestMs(permission.grant), endOf(permission.grant));
  }

  /** Ends `out` from inside the chain: time is up, access ended, the finger went silent, or a pulse failed. */
  private async finish(out: Output, failure: Failure | null): Promise<Failure | null> {
    this.take();
    this.markSocket(out.client.socket, { mustLift: true });
    await this.end(out);
    const socket = this.socketOf(out.client.socket);
    if (failure && socket) this.push(socket, { type: 'error', ...failure });
    await this.broadcast(out.client.device);
    return failure;
  }

  /** Takes the output off, so that nothing more is sent for it. A cooldown counts from here. */
  private take() {
    const out = this.output;
    this.output = null;
    this.ahead = null;
    clearTimeout(this.reader);
    clearTimeout(this.timer);
    if (out?.sent) {
      this.lastCommandAt = Date.now();
      this.ctx.waitUntil(this.history.settle(out, this.sending?.result));
    }
    return out;
  }

  /** Stops the device after `out` was taken off. */
  private async end(out: Output) {
    if (!out.sent) return this.keep();
    await this.halt(out.client.device, out);
  }

  /**
   * Tells the device to stop, by every way that `out` used and without one waiting for the other. When the last of them is
   * gone, or nobody knows what was running, by every way that is there.
   */
  private async halt(device: string, out: Output | null): Promise<DriverResult> {
    const { sending } = this;
    const previous = this.stopping;
    let over = false;
    const told = new Map<Lane, Promise<DriverResult>>();
    const tell = (lane: Lane) => {
      const answer = told.get(lane) ?? this.stopBy(lane, sending?.lane === lane ? sending.result : null, () => over);
      told.set(lane, answer);
      return answer;
    };
    /** What the way of the last pulse says. Null without one, or when it is gone. */
    const decided = async (last: Lane | undefined) => {
      if (!last || last.down) return null;
      const result = await tell(last);
      return result.ok || !last.down ? result : null;
    };
    const everywhere = async (): Promise<DriverResult> => {
      // A stop does not wait for a database that fails.
      const lanes = await this.connected(device).catch(() => this.lanes);
      if (!lanes.length) return { ok: false, error: 'Stored credentials cannot be read' };
      // Also one that seems to be offline. What it says only counts when there is no other.
      for (const lane of lanes) void tell(lane);
      const here = lanes.filter(({ down }) => !down);
      const result = await decided(here.find(({ way }) => way === this.last));
      if (result) return result;
      const answers = (here.length ? here : lanes).map(tell);
      const confirmed = answers.map((answer) => answer.then((result) => (result.ok ? result : Promise.reject(result))));
      return Promise.any(confirmed).catch(() => answers[0]!);
    };
    const run = (async (): Promise<DriverResult> => {
      for (const lane of out?.used ?? []) void tell(lane);
      const result = (await decided(out?.lane)) ?? (await everywhere());
      over = true;
      await previous;
      return result;
    })();
    this.stopping = run;
    this.confirmedAt = null;
    // A restart during the stop must not bring the output back.
    void this.keep();
    const result = await run;
    if (this.stopping === run) this.stopping = null;
    if (!result.ok) return this.stopFailed(result.error);
    this.last = null;
    this.confirmedAt = Date.now();
    this.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: this.confirmedAt, stopUnconfirmed: false, way: null };
    await this.keep();
    return result;
  }

  /** Tells one way, now and again after the pulse still on its way there, until it confirms or another one did. OpenShock is not asked again when it has no requests left. */
  private async stopBy(lane: Lane, sending: Promise<unknown> | null, over: () => boolean): Promise<DriverResult> {
    const attempt = () => {
      this.budget.spend(lane, 1, this.output?.lane === lane);
      return lane.stop().catch((): SendResult => ({ ok: false, error: 'The provider did not answer' }));
    };
    let result = await attempt();
    if (sending) {
      await sending;
      result = await attempt();
    }
    for (const ms of STOP_RETRY_MS) {
      if (result.ok || result.limited || over() || lane.down) break;
      await wait(ms);
      if (over()) break;
      result = await attempt();
    }
    return result;
  }

  private async stopFailed(error: string): Promise<DriverResult> {
    this.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: true, way: null };
    await this.keep();
    return { ok: false, error };
  }

  async alarm() {
    if (this.pause && this.pause.until <= Date.now()) {
      const { device } = this.pause;
      this.pause = null;
      await this.ctx.storage.put('pause', null);
      this.ctx.waitUntil(phonesOf(this.env, device).then((phones) => wake(this.env, phones)));
    }
    const out = this.output;
    if (!out) return this.nudge();
    if (out === this.interrupted) return void (await this.finish(out, { error: 'interrupted' }));
    const now = Date.now();
    if (out.client.socket !== null && now - out.heartbeatAt >= HEARTBEAT_MS) await this.finish(out, { error: 'heartbeat_lost' });
    else if (now >= out.nextAt) await this.pulse(out);
    else await this.save();
  }

  // Live sockets

  async fetch(req: Request): Promise<Response> {
    const client: Client & Pick<Attachment, 'page'> = JSON.parse(req.headers.get('x-session-client')!);
    await this.identify(client);
    const permission = await access(this.env.DB, client.actor, client.device);
    if (!permission) return Response.json({ error: 'device_not_found' }, { status: 404 });
    if (!canView(permission)) return Response.json({ error: 'view_required' }, { status: 403 });
    const protocol = req.headers.get('Sec-WebSocket-Protocol');
    const headers = protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined;
    // The only per-device key that gets here is the one of a cable.
    const { radio } = await this.look(client.device);
    if (client.actor.kind === 'device_key') return new Response(null, { status: 101, webSocket: this.plug(client, permission.kind, radio), headers });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [LIVE]);
    pair[1].serializeAttachment({ ...client, socket: crypto.randomUUID(), pressing: false, mustLift: false } satisfies Attachment);
    this.push(pair[1], this.frame(client));
    this.ctx.waitUntil(this.warm(client));
    return new Response(null, { status: 101, webSocket: pair[0], headers });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let raw: unknown;
    try {
      if (typeof data === 'string' && data.length <= 20_000) raw = JSON.parse(data);
    } catch {
      /* Rejected below. */
    }
    if (this.isPhone(ws)) {
      if (CableClockQuestionSchema.safeParse(raw).success) return this.push(ws, { type: 'clock', at: Date.now() });
      const answer = CableAnswerSchema.safeParse(raw);
      if (!answer.success) return this.unplug(ws, 1008, 'Invalid message');
      // One that another replaced counts its orders from 1 too.
      if (ws.readyState === WebSocket.OPEN) this.cableOf(ws).answer(answer.data);
      return;
    }
    const message = LiveMessageSchema.safeParse(raw);
    if (!message.success) return this.close(ws, 1008, 'Invalid message');
    if (message.data.type === 'auth') return this.renew(ws, message.data.token);
    if (message.data.type === 'ready') return this.warm(this.attachment(ws));
    if (message.data.type === 'release') {
      this.mark(ws, { pressing: false, mustLift: false });
      return this.lift(ws);
    }
    const { level, mode, warn, forMs = NEVER, way, failover } = message.data;
    const client = this.attachment(ws);
    if (level === 0 && this.output?.client.socket !== client.socket) return this.lift(ws);
    if (!client.pressing) this.mark(ws, { pressing: true });
    if (client.mustLift) return this.push(ws, { type: 'error', error: 'release_required' });
    const out = this.output;
    if (out?.client.socket === client.socket) {
      out.heartbeatAt = Date.now();
      steer(out.course, { way, failover });
      if (level === 0) {
        const resting = this.rest(out);
        this.push(ws, this.frame(client));
        return resting;
      }
      out.intensity = level;
      out.mode = mode;
      out.warn = warn;
      // A pulse that is being checked or sent plans the next one itself.
      if (out.nextAt !== Infinity) this.plan(out, out.nextAt);
      return this.push(ws, this.frame(client));
    }
    // The first message of a hold is still being checked. The newest level wins.
    const waiting = [...this.starting].find((s) => s.client.socket === client.socket);
    if (waiting) {
      Object.assign(waiting, { intensity: level, mode, warn, way, failover });
      return this.push(ws, this.frame(client));
    }
    if (client.actor.expires <= Date.now()) return this.close(ws, CLOSE_EXPIRED, 'Token expired');
    const person: Client = { device: client.device, actor: client.actor, socket: client.socket };
    const failure = await this.start({ client: person, mode, intensity: level, durationMs: forMs, warn, way, failover });
    // A refused hold must not begin by itself later, when the reason goes away under a finger still down.
    if (!failure || failure.error === 'cancelled') return;
    if (failure.error === 'device_not_found') return this.close(ws, CLOSE_DENIED, 'Access ended');
    if (this.attachment(ws).mustLift) return;
    this.mark(ws, { mustLift: true });
    this.push(ws, { type: 'error', ...failure });
  }

  private async warm(client: Client) {
    try {
      for (const lane of await this.connected(client.device)) lane.warm();
      await this.lookAs(client);
    } catch {
      /* The next command says what is wrong. */
    }
  }

  /** The finger left the screen. This needs no permission check and waits for nothing. */
  private async lift(ws: WebSocket) {
    const client = this.attachment(ws);
    const { socket, device } = client;
    for (const start of this.starting) if (start.client.socket === socket) this.starting.delete(start);
    const out = this.output;
    if (out?.client.socket !== socket) return this.push(ws, this.frame(client));
    this.take();
    await this.end(out);
    await this.broadcast(device);
  }

  /** Swaps in a fresh token, for the same person only. */
  private async renew(ws: WebSocket, token: string) {
    const { actor: current, page } = this.attachment(ws);
    const actor = await (token.startsWith(TOKEN_PREFIX) ? verifyIntegration(this.env.DB, token) : this.verify(token, this.env, page));
    if (!actor || actor.kind !== current.kind || actor.id !== current.id) return this.close(ws, CLOSE_EXPIRED, 'Token refused');
    this.mark(ws, { actor });
    const out = this.output;
    if (out?.client.socket !== this.attachment(ws).socket) return;
    out.client.actor = actor;
    // What was read ends with the token before.
    if (this.ahead) this.know(out);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    // 1005 and 1006 are only ever reported, never sent.
    const answer = code === 1005 || code === 1006 || code === 1015 ? 1000 : code;
    if (this.isPhone(ws)) return this.unplug(ws, answer, reason);
    await this.lift(ws);
    this.close(ws, answer, reason);
  }
  async webSocketError(ws: WebSocket) {
    if (this.isPhone(ws)) return this.unplug(ws, 1011, 'Broken');
    await this.lift(ws);
  }

  // The phones and computers with the hub on their cable

  private isPhone(ws: WebSocket) {
    return this.ctx.getTags(ws).includes(CABLE);
  }
  private cableOf(ws: WebSocket) {
    const { link, kind } = phoneOn(ws);
    return this.cables.of(link, kind);
  }
  /** Whether one with these keys is there, and the hub with it. */
  async plugged(links: string[]) {
    return this.cables.phones.some((ws) => links.includes(phoneOn(ws).link));
  }
  /** This key has another secret now, so whoever is here with the one before has to open its socket again. */
  async unplugKey(link: string) {
    for (const ws of this.cables.phones) if (phoneOn(ws).link === link) await this.unplug(ws, 1000, 'Another secret');
  }
  /** One of them has the hub ready. Its last socket is the one that counts. */
  private plug({ device, actor }: Client, kind: DriverKind, radio: Radio | null): WebSocket {
    const cable = this.cables.of(actor.id, kind);
    const before = cable.phone;
    if (before) this.close(before, 1000, 'Another one opened');
    cable.drop(before);
    this.confirmedAt = null;
    const pair = new WebSocketPair();
    const phone: Phone = { device, link: actor.id, kind, ...this.cables.next() };
    this.ctx.acceptWebSocket(pair[1], [CABLE]);
    pair[1].serializeAttachment(phone);
    pair[1].send(JSON.stringify({ type: 'clock', at: Date.now() } satisfies CableClock));
    if (radio) this.push(pair[1], { type: 'radio', ...radio });
    // It also closes this one, when its key went while it was being checked.
    this.ctx.waitUntil(this.refresh(device));
    // The one before may have gone without hearing the last stop.
    if (this.shown.stopUnconfirmed) this.ctx.waitUntil(this.release(device));
    return pair[0];
  }
  /** The socket of a phone is over. A running output looks for another way now, unless the phone already has another socket. */
  private async unplug(ws: WebSocket, code: number, reason: string) {
    this.close(ws, code, reason);
    const cable = this.cableOf(ws);
    if (cable.phone) return;
    cable.drop(ws);
    if (this.output?.lane === cable) this.hurry(this.output);
    await this.refresh(phoneOn(ws).device);
  }

  // Helpers

  /**
   * A hold needs a live token. A one-shot was authorised when it was sent, so only the grant or the invitation
   * can end it: a sign-in token lasts a minute, less than what an owner may ask for.
   */
  private standingOf({ actor, device, socket }: Client) {
    return readAccess(this.env.DB, socket === null ? { ...actor, expires: NEVER } : actor, device);
  }
  private async permissionOf(client: Client) {
    return (await this.standingOf(client))();
  }
  private attachment(ws: WebSocket) {
    return ws.deserializeAttachment() as Attachment;
  }
  private mark(ws: WebSocket, change: Partial<Attachment>) {
    ws.serializeAttachment({ ...this.attachment(ws), ...change });
  }
  private socketOf(socket: string | null) {
    return socket === null ? undefined : this.ctx.getWebSockets(LIVE).find((ws) => this.attachment(ws).socket === socket);
  }
  private markSocket(socket: string | null, change: Partial<Attachment>) {
    const ws = this.socketOf(socket);
    if (ws) this.mark(ws, change);
  }
  /** The state as `client` sees it. */
  private frame(client: Client): StateFrame {
    const busy = this.output !== null && who(this.output.client) !== who(client);
    return { type: 'state', simulated: this.simulated, ...this.shown, busy, warning: !!this.output?.warning };
  }
  private push(ws: WebSocket, frame: LiveFrame | CableRadio | CableClock) {
    try {
      ws.send(JSON.stringify(frame));
    } catch {
      /* Already closed. */
    }
  }
  private close(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {
      /* Already closed. */
    }
  }
  private async broadcast(device: string) {
    const sockets = this.ctx.getWebSockets(LIVE);
    if (!sockets.length) return;
    await this.look(device).catch(() => {
      /* Keep the last known answer. */
    });
    await Promise.all(
      sockets.map(async (ws) => {
        const client = this.attachment(ws);
        const { actor } = client;
        if (actor.expires <= Date.now()) return this.close(ws, CLOSE_EXPIRED, 'Token expired');
        try {
          if (!canView(await access(this.env.DB, actor, device))) return this.close(ws, CLOSE_DENIED, 'Access ended');
        } catch {
          return this.close(ws, 1011, 'State unavailable');
        }
        this.push(ws, this.frame(client));
      }),
    );
  }
  private async save() {
    const out = this.output;
    const saved: Saved = { output: null, shown: this.shown, last: this.last, lastCommandAt: this.lastCommandAt, simulated: this.simulated };
    if (this.stopping)
      saved.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: true, way: null };
    if (out) {
      const { lane: _, used: __, logged: ___, ...plain } = out;
      saved.output = plain;
    }
    await this.ctx.storage.put('state', saved);
    if (this.output !== out) return;
    if (!out) return this.idleAlarm();
    const silentAt = out.client.socket === null ? Infinity : out.heartbeatAt + HEARTBEAT_MS;
    const at = Math.min(out.nextAt, silentAt);
    await this.ctx.storage.setAlarm(at === Infinity ? Date.now() + FALLBACK_ALARM_MS : at);
  }
  /** Saves after a stop, whose answer must not depend on storage. */
  private async keep() {
    try {
      await this.save();
    } catch (error) {
      console.error('save', error);
    }
  }
}
