import { DurableObject } from 'cloudflare:workers';
import {
  CableAnswerSchema,
  checkCommand,
  HEARTBEAT_MS,
  LiveMessageSchema,
  longestMs,
  MAX_WARN,
  ONE_SHOCK_MS,
  WARNING,
  warningLevel,
  type CableClock,
  type Command,
  type DeviceDriver,
  type DriverCommand,
  type DriverResult,
  type LiveFrame,
  type StateFrame,
} from '@concurrent/core';
import { access, canView, type Access, type Env } from './access';
import { createVerifier, type Actor } from './auth';
import { Cable, CABLE, NOT_CONNECTED, phoneOn, type Phone } from './cable';
import { driverOf, linkOf, wayOf, type LinkedDriver } from './connections';
import { TOKEN_PREFIX, verifyIntegration } from './oauth';
import { phonesOf, wake } from './push';
import { simulator } from './simulator';

/** Someone acting on a device. `socket` is null for plain requests. */
export type Client = { device: string; actor: Actor; socket: string | null };
/**
 * Kept on each live socket. `pressing` is whether the last thing heard was a hold. When output is cut under
 * someone's finger, `mustLift` makes them lift before they can hold again.
 */
type Attachment = Client & { socket: string; pressing: boolean; mustLift: boolean };

/** One row of the history: an output, for as long as its mode stays the same. */
type Use = {
  /** Null until it is written. */
  row: number | null;
  mode: DriverCommand['mode'];
  /** The level it began at, and the highest it went. */
  from: number;
  peak: number;
  since: number;
};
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
  /** The link the pulses go to. A relink ends the output instead of moving it. */
  link: string | null;
  endsAt: number;
  heartbeatAt: number;
  /** When the next pulse is due. Infinity while one is being sent. */
  nextAt: number;
  /** Whether anything went to the provider. Then ending this output must tell it to stop. */
  sent: boolean;
  /** What the last pulse carried, before limits. Null while the device is quiet. */
  playing: Pick<DriverCommand, 'mode' | 'intensity'> | null;
  /** When the last pulse left. */
  sentAt: number;
  /** Between the warning of a shock and the shock. */
  warning: boolean;
  /** The warning that arrived, until something else goes. */
  warned: { at: number; intensity: number; spaceId: string } | null;
  /** Until then a shock belongs to the one before, or to its warning, and needs no other. */
  clearUntil: number;
  /** What the history says of it now. Null until something reached the device. */
  use: Use | null;
  /** The driver that sent the last pulse. Lost in a restart. */
  driver?: DeviceDriver;
  /** Done when the rows of its uses are written. Lost in a restart. */
  logged?: Promise<void>;
};
/** A start waiting for its permission check. Removing it from `starting` cancels it. */
type Start = { client: Client; mode: DriverCommand['mode']; intensity: number; durationMs: number; warn?: number };
type Saved = { output: Output | null; shown: Omit<StateFrame, 'type' | 'simulated' | 'busy' | 'warning'>; lastCommandAt: number | null; simulated: boolean };
type Failure = { error: string; detail?: string };
export type Reply = { ok: true; state: StateFrame } | ({ ok: false } & Failure);

const NEVER = Number.MAX_SAFE_INTEGER;
/** The tag of the sockets of people. The phone with the hub on its cable has another. */
const LIVE = 'live';
const STOP_RETRY_MS = [150, 400];
const FALLBACK_ALARM_MS = 5000;
/** The connection to PiShock closes after 30 s without use. */
const NUDGE_EVERY_MS = 20_000;
/** Staying awake is billed, and people forget to say that they took it off. This long after the last use it ends. */
const AWAKE_MS = 12 * 3_600_000;
/** Many uses in a row wake the phones only this often. Each of them reads the device, which also asks its provider. */
const TELL_EVERY_MS = 10_000;
/** Requests that may go out faster than the provider's pace before new ones wait. */
const BURST = 10;
export const TOKEN_EXPIRED = 4401;
export const ACCESS_ENDED = 4403;
const who = ({ actor }: Client) =>
  actor.kind === 'device_key'
    ? 'member:' + actor.userId
    : actor.kind === 'guest'
      ? `guest:${actor.id}:${actor.visitor}`
      : actor.kind + ':' + actor.id;
/** Whose warnings count together. A public link is one, whoever opens it, so there are never more than the owner made. */
const warnedAs = (client: Client) => (client.actor.kind === 'guest' ? 'guest:' + client.actor.id : who(client));
const auditActor = (client: Client) =>
  client.actor.kind === 'device_key'
    ? 'device_key:' + client.actor.id + ':' + client.actor.userId
    : client.actor.kind === 'integration'
      ? `integration:${client.actor.id}:${client.actor.name}:${client.actor.userId}`
      : who(client);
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
  };
  private lastCommandAt: number | null = null;
  /** When each person last sent a shock that had a warning. */
  private warned = new Map<string, number>();
  private simulated = true;
  /** What was running before a restart. It is ended, not taken up again. */
  private interrupted: Output | null = null;
  private readonly starting = new Set<Start>();
  private sending: Promise<DriverResult> | null = null;
  private stopping: Promise<DriverResult> | null = null;
  /** Kept between outputs, with its connection to the provider. */
  private hardware: LinkedDriver | null = null;
  /** By their key. An output may still have to end on the one before. */
  private readonly cables = new Map<string, Cable>();
  /** Requests not yet paid off, as counted at `at`. One is paid off every `changeMs`. */
  private debt = { requests: 0, at: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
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
  /** When the phones were last told of a use, and the timer that tells them of the ones since. */
  private toldAt = 0;
  private telling: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const [saved, pause, awake, warned] = await Promise.all([
        ctx.storage.get<Saved>('state'),
        ctx.storage.get<typeof this.pause>('pause'),
        ctx.storage.get<typeof this.awake>('awake'),
        ctx.storage.get<typeof this.warned>('warned'),
      ]);
      this.pause = pause ?? null;
      this.awake = awake ?? null;
      if (warned) this.warned = warned;
      if (saved) ({ output: this.output, shown: this.shown, lastCommandAt: this.lastCommandAt, simulated: this.simulated } = saved);
      if (!this.output) return;
      this.interrupted = this.output;
      // What last reached the device is not known for sure, so ending this always tells it to stop.
      Object.assign(this.output, { nextAt: 0, sent: true });
      await ctx.storage.setAlarm(Date.now()).catch((error) => console.error('alarm', error));
    });
  }

  // Commands

  async state(client: Client): Promise<Reply> {
    const permission = await access(this.env.DB, client.actor, client.device);
    if (!permission) return { ok: false, error: 'device_not_found' };
    if (!canView(permission)) return { ok: false, error: 'view_required' };
    try {
      this.simulated = (await linkOf(this.env.DB, client.device)) === null;
    } catch {
      /* Keep the last known answer. */
    }
    return { ok: true, state: this.frame(client) };
  }

  async command(client: Client, command: Command): Promise<Reply> {
    if (command.mode === 'stop') return this.stopAll(client);
    const failure = await this.start({ client, ...command });
    return failure ? { ok: false, ...failure } : { ok: true, state: this.frame(client) };
  }

  /** Stops everyone. A linked device is told to stop even when nothing seems to be running. */
  private async stopAll(client: Client): Promise<Reply> {
    const asked = access(this.env.DB, client.actor, client.device).catch(() => undefined);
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
    const stopped = await this.cut(client.device, permission?.kind ?? 'pishock');
    await this.log(client, permission?.spaceId ?? '', { mode: 'stop' }, stopped.ok ? 'stopped' : 'stop_failed');
    await this.broadcast(client.device);
    return stopped.ok
      ? { ok: true, state: this.frame(client) }
      : { ok: false, error: 'stop_failed', detail: stopped.error };
  }

  /** Ends any output before the link or the device goes away. False when the provider did not confirm. */
  async release(device: string): Promise<boolean> {
    this.starting.clear();
    if (!this.output && !this.shown.stopUnconfirmed) return (await this.stopping)?.ok ?? true;
    const stopped = await this.cut(device, 'pishock');
    await this.broadcast(device);
    return stopped.ok;
  }

  /**
   * After a link, a grant or a pause changed, the device was put on or taken off, or its hub went on or off a cable: ends an
   * output that is no longer allowed or goes another way without waiting for its next pulse, closes the sockets of people
   * and phones that lost access, and tells the rest to read the device again.
   */
  async refresh(device: string) {
    const out = this.output;
    // Only the ones that are here before the database is read. A later one may have a newer key than the answer.
    const phones = this.ctx.getWebSockets(CABLE);
    const [permission, link] = await Promise.all([
      out ? this.permissionOf(out.client).catch(() => undefined) : undefined,
      linkOf(this.env.DB, device).catch(() => undefined),
    ]);
    if (out && this.output === out) {
      const { mode, intensity } = out;
      const check = permission && checkCommand(permission, { mode, intensity, durationMs: 1 }, Date.now(), null);
      const moved = link !== undefined && link !== out.link;
      const error = permission === null ? 'device_not_found' : check && !check.allowed ? check.reason : moved ? 'cancelled' : null;
      if (error) await this.finish(out, { error });
    }
    for (const ws of phones) {
      // A phone that is still the one opens another.
      if (link === undefined) this.close(ws, 1011, 'State unavailable');
      else if (phoneOn(ws).link !== link) this.close(ws, ACCESS_ENDED, 'Access ended');
      else this.push(ws, { type: 'access' });
    }
    for (const ws of this.ctx.getWebSockets(LIVE)) this.push(ws, { type: 'access' });
    await this.broadcast(device);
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
        const driver = await this.connected(awake.device);
        if (this.awake !== awake) return;
        if (!driver?.keepAwake) return await this.keepAwake(null);
        if (!this.output && !this.stopping) driver.keepAwake();
      } catch (error) {
        console.error('awake', error);
      }
    }
    if (!this.output) await this.idleAlarm();
  }

  /** Cancels everything received so far, makes everyone lift, and stops the device. */
  private cut(device: string, kind: DeviceDriver['kind']): Promise<DriverResult> {
    this.starting.clear();
    for (const ws of this.ctx.getWebSockets(LIVE)) if (this.attachment(ws).pressing) this.mark(ws, { mustLift: true });
    return this.halt(device, kind, this.take()?.driver);
  }

  private async start(start: Start): Promise<Failure | null> {
    const { client } = start;
    this.starting.add(start);
    let permission: Access | null;
    let link: string | null;
    try {
      [permission, link] = await Promise.all([this.permissionOf(client), linkOf(this.env.DB, client.device)]);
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
      await this.log(client, permission.spaceId, command, refusal);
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
      link,
      endsAt: Math.min(now + durationMs, NEVER),
      heartbeatAt: now,
      nextAt: 0,
      sent: false,
      playing: null,
      sentAt: 0,
      warning: false,
      warned: null,
      clearUntil: 0,
      use: null,
    };
    this.output = out;
    this.lastCommandAt = now;
    const failure = await this.pulse(out);
    // Devices start as worn, without anyone saying it.
    if (this.output === out && !this.awake && out.driver?.keepAwake) {
      this.nudgeAt = Date.now() + NUDGE_EVERY_MS;
      await this.keepAwake(client.device).catch((error) => console.error('awake', error));
    }
    if (failure && !out.use) await this.log(client, permission.spaceId, check.allowed ? check.clamped : command, failure.error);
    await out.logged;
    return failure;
  }

  // Output

  private async connected(device: string) {
    const way = await wayOf(this.env.DB, device);
    if (way?.cable) return (this.hardware = this.cableOf(way.link));
    const found = way && (await driverOf(this.env, device, way, this.hardware));
    const kept = this.hardware;
    // Two calls at once must end up with one driver, and one connection.
    if (found && kept?.link === found.link && kept.sealedAccount === found.sealedAccount) return kept;
    return (this.hardware = found);
  }

  private owed({ timing }: DeviceDriver) {
    return Math.max(0, this.debt.requests - (Date.now() - this.debt.at) / timing.changeMs);
  }
  private spend(driver: DeviceDriver) {
    // The cap keeps a flood of stops from holding back later output for more than a few seconds.
    this.debt = { requests: Math.min(this.owed(driver) + 1, 2 * BURST), at: Date.now() };
  }
  /** When the budget has room for a pulse that is not a renewal. Stops never ask. */
  private roomAt(driver: DeviceDriver) {
    return Date.now() + (this.owed(driver) - BURST) * driver.timing.changeMs;
  }

  /** Sets when `out` sends next: at `renewAt`, or sooner when what was asked for is not what is playing. */
  private plan(out: Output, renewAt: number) {
    const { playing, driver } = out;
    out.nextAt = renewAt;
    if (driver && out.intensity > 0 && (playing?.intensity !== out.intensity || playing.mode !== out.mode)) {
      const soonest = Math.max(out.sentAt + driver.timing.changeMs, this.roomAt(driver));
      out.nextAt = playing ? Math.min(renewAt, soonest) : soonest;
    }
    // The alarm does the same if this timer is lost or late.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.output === out) this.alarm().catch((error) => console.error('timer', error));
    }, out.nextAt - Date.now());
  }

  /** Quiets the device and keeps the output, so the next level goes on with it. */
  private async rest(out: Output) {
    out.intensity = 0;
    if (!out.playing) return;
    out.playing = null;
    const stopped = await this.halt(out.client.device, 'pishock', out.driver);
    if (stopped.ok) await this.broadcast(out.client.device);
    else if (this.output === out) await this.finish(out, { error: 'stop_failed', ...(stopped.error && { detail: stopped.error }) });
  }

  /** Sends the next pulse of `out`, after checking again that it is still allowed. At rest it only checks. */
  private async pulse(out: Output): Promise<Failure | null> {
    const { client } = out;
    out.nextAt = Infinity;
    while (this.stopping) await this.stopping;
    if (!out.sent && this.hardware) await wait(this.roomAt(this.hardware) - Date.now());
    let permission: Access | null;
    let driver: DeviceDriver;
    let link: string | null;
    try {
      const [allowed, hardware] = await Promise.all([this.permissionOf(client), this.connected(client.device)]);
      permission = allowed;
      this.simulated = hardware === null;
      driver = hardware ?? simulator(allowed?.kind ?? 'pishock');
      link = hardware?.link ?? null;
    } catch {
      return this.output === out ? this.finish(out, { error: 'credentials_unavailable' }) : { error: 'cancelled' };
    }
    for (const asked of this.asked) await asked;
    // A rest may have begun meanwhile.
    while (this.stopping) await this.stopping;
    if (this.output !== out) return { error: 'cancelled' };
    const now = Date.now();
    if (!permission) return this.finish(out, { error: 'device_not_found' });
    if (client.socket !== null && now - out.heartbeatAt >= HEARTBEAT_MS) return this.finish(out, { error: 'heartbeat_lost' });
    const { mode, intensity } = out;
    const check = checkCommand(permission, { mode, intensity, durationMs: driver.timing.pulseMs }, now, null);
    if (!check.allowed) return this.finish(out, { error: check.reason });
    const command = check.clamped as DriverCommand;
    if (out.link !== link) return this.finish(out, { error: 'cancelled' });
    if (!out.sent && intensity > 0) {
      out.endsAt = Math.min(out.endsAt + now - out.askedAt, NEVER);
      if (out.startedAt === out.askedAt) out.startedAt = now;
    }
    const shock = mode === 'shock' && intensity > 0;
    const { warning, warned } = out;
    out.warning = false;
    if (warning && warned) {
      // The time that was asked for begins after the warning.
      const waited = now - warned.at;
      out.endsAt = Math.min(out.endsAt + waited, NEVER);
      out.startedAt += waited;
    }
    if (warned && intensity > 0) {
      out.warned = null;
      if (shock && now < out.clearUntil) this.remember(client, now);
    }
    const left = this.endOf(out, permission) - now;
    if (left < driver.timing.minMs)
      return this.finish(out, out.sent ? null : { error: 'duration_too_short', detail: `${driver.timing.minMs} ms` });
    out.driver = driver;
    if (intensity === 0) {
      this.plan(out, now + Math.min(driver.timing.renewMs, left));
      if (warning) this.shown = { ...this.shown, mode: null };
      await this.keep();
      if (warning) await this.broadcast(client.device);
      return null;
    }
    // Before anything counts as sent, so there is nothing to stop.
    if (driver instanceof Cable && !driver.phone) return this.finish(out, { error: 'send_failed', detail: NOT_CONNECTED });
    if (shock) {
      const level = now < out.clearUntil ? null : warningLevel(permission, out.warn, now - (this.warned.get(warnedAs(client)) ?? -Infinity));
      if (level !== null) return this.warn(out, driver, permission.spaceId, level, command.intensity, now);
      out.clearUntil = now + ONE_SHOCK_MS;
    }
    out.playing = { mode, intensity };
    out.sentAt = now;
    this.shown = { ...this.shown, mode, requestedLevel: command.intensity, stopUnconfirmed: false };
    if (warning) this.answer(out);
    const { spaceId } = permission;
    const sent = await this.transmit(out, driver, { ...command, durationMs: Math.min(driver.timing.pulseMs, left) }, () => this.note(out, spaceId, command, left));
    if (this.output !== out) return null;
    if (!sent.ok && out.playing) return this.finish(out, { error: 'send_failed', detail: sent.error });
    this.plan(out, now + Math.min(driver.timing.renewMs, left));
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

  /** `felt` runs when it arrived, also when the output ended meanwhile, and before anyone who waits for `sending` goes on. */
  private async transmit(out: Output, driver: DeviceDriver, command: DriverCommand, felt: () => void): Promise<DriverResult> {
    out.sent = true;
    this.spend(driver);
    const sending = driver
      .send(command)
      .catch((): DriverResult => ({ ok: false, error: 'The provider did not answer' }))
      .then((result) => {
        if (result.ok) felt();
        return result;
      });
    this.sending = sending;
    const sent = await sending;
    if (this.sending === sending) this.sending = null;
    return sent;
  }

  /**
   * Sends the vibration that goes before a shock and, after a moment, the shock. Whoever lets go or stops meanwhile
   * sends none, and without a warning that arrived there is none either.
   */
  private async warn(out: Output, driver: DeviceDriver, spaceId: string, level: number, shock: number, at: number): Promise<Failure | null> {
    const vibrate = (intensity: number) =>
      this.transmit(out, driver, { mode: 'vibrate', intensity, durationMs: WARNING.durationMs }, () => (out.warned = { at, intensity, spaceId }));
    // It is short and ends by itself, so a rest has nothing to stop.
    out.playing = null;
    out.sentAt = at;
    out.warning = true;
    this.shown = { ...this.shown, mode: 'shock', requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: false };
    this.answer(out);
    let sent = await vibrate(level);
    // The provider may have a lower limit of its own. The shock has to fit in it too.
    if (!sent.ok && level > shock && this.output === out) sent = await vibrate(shock);
    if (this.output !== out) return { error: 'cancelled' };
    if (!sent.ok) return this.finish(out, { error: 'send_failed', detail: sent.error });
    out.clearUntil = Date.now() + WARNING.leadMs + ONE_SHOCK_MS;
    this.ctx.waitUntil(Promise.all([this.keep(), this.broadcast(out.client.device)]));
    await wait(WARNING.leadMs);
    return this.output === out ? this.pulse(out) : { error: 'cancelled' };
  }

  /** This person had a warning before the shock that goes now. */
  private remember(client: Client, now: number) {
    for (const [person, at] of this.warned) if (now - at >= MAX_WARN * 1000) this.warned.delete(person);
    this.warned.set(warnedAs(client), now);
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
    const { expiresAt } = permission.grant;
    return Math.min(out.endsAt, out.startedAt + longestMs(permission.grant), expiresAt ? Date.parse(expiresAt) : NEVER);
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
    clearTimeout(this.timer);
    if (out?.sent) {
      this.lastCommandAt = Date.now();
      this.ctx.waitUntil(this.settle(out, this.sending));
    }
    return out;
  }

  /** Stops the device after `out` was taken off. */
  private async end(out: Output) {
    if (!out.sent) return this.keep();
    await this.halt(out.client.device, 'pishock', out.driver);
  }

  /** Tells the device to stop, now and again after any pulse still on its way to the provider. */
  private async halt(device: string, kind: DeviceDriver['kind'], known?: DeviceDriver): Promise<DriverResult> {
    const sending = this.sending;
    const previous = this.stopping;
    const attempt = (driver: DeviceDriver) => {
      this.spend(driver);
      return driver.stop().catch((): DriverResult => ({ ok: false, error: 'The provider did not answer' }));
    };
    const run = (async (): Promise<DriverResult> => {
      let driver = known;
      if (!driver)
        try {
          const hardware = await this.connected(device);
          this.simulated = hardware === null;
          driver = hardware ?? simulator(kind);
        } catch {
          await previous;
          return { ok: false, error: 'Stored credentials cannot be read' };
        }
      let result = await attempt(driver);
      if (sending) {
        await sending;
        result = await attempt(driver);
      }
      for (const ms of STOP_RETRY_MS) {
        if (result.ok) break;
        await wait(ms);
        result = await attempt(driver);
      }
      await previous;
      return result;
    })();
    this.stopping = run;
    // A restart during the stop must not bring the output back.
    void this.keep();
    const result = await run;
    if (this.stopping === run) this.stopping = null;
    if (!result.ok) return this.stopFailed(result.error);
    this.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: Date.now(), stopUnconfirmed: false };
    await this.keep();
    return result;
  }

  private async stopFailed(error: string): Promise<DriverResult> {
    this.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: true };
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
    const client: Client = JSON.parse(req.headers.get('x-session-client')!);
    const permission = await access(this.env.DB, client.actor, client.device);
    if (!permission) return Response.json({ error: 'device_not_found' }, { status: 404 });
    if (!canView(permission)) return Response.json({ error: 'view_required' }, { status: 403 });
    // The only per-device key that gets here is the one of a cable.
    if (client.actor.kind === 'device_key') return this.plug(client);
    this.simulated = (await linkOf(this.env.DB, client.device)) === null;
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [LIVE]);
    pair[1].serializeAttachment({ ...client, socket: crypto.randomUUID(), pressing: false, mustLift: false } satisfies Attachment);
    this.push(pair[1], this.frame(client));
    this.ctx.waitUntil(this.warm(client.device));
    const protocol = req.headers.get('Sec-WebSocket-Protocol');
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined,
    });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    let raw: unknown;
    try {
      if (typeof data === 'string' && data.length <= 20_000) raw = JSON.parse(data);
    } catch {
      /* Rejected below. */
    }
    if (this.isPhone(ws)) {
      const answer = CableAnswerSchema.safeParse(raw);
      if (!answer.success) return this.unplug(ws, 1008, 'Invalid message');
      // One that another replaced counts its orders from 1 too.
      if (ws.readyState === WebSocket.OPEN) this.cableOf(phoneOn(ws).link).answer(answer.data);
      return;
    }
    const message = LiveMessageSchema.safeParse(raw);
    if (!message.success) return this.close(ws, 1008, 'Invalid message');
    if (message.data.type === 'auth') return this.renew(ws, message.data.token);
    if (message.data.type === 'ready') return this.warm(this.attachment(ws).device);
    if (message.data.type === 'release') {
      this.mark(ws, { pressing: false, mustLift: false });
      return this.lift(ws);
    }
    const { level, mode, warn, forMs = NEVER } = message.data;
    const client = this.attachment(ws);
    if (level === 0 && this.output?.client.socket !== client.socket) return this.lift(ws);
    if (!client.pressing) this.mark(ws, { pressing: true });
    if (client.mustLift) return this.push(ws, { type: 'error', error: 'release_required' });
    const out = this.output;
    if (out?.client.socket === client.socket) {
      out.heartbeatAt = Date.now();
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
      waiting.intensity = level;
      waiting.mode = mode;
      waiting.warn = warn;
      return this.push(ws, this.frame(client));
    }
    if (client.actor.expires <= Date.now()) return this.close(ws, TOKEN_EXPIRED, 'Token expired');
    const person: Client = { device: client.device, actor: client.actor, socket: client.socket };
    const failure = await this.start({ client: person, mode, intensity: level, durationMs: forMs, warn });
    // A refused hold must not begin by itself later, when the reason goes away under a finger still down.
    if (!failure || failure.error === 'cancelled') return;
    if (failure.error === 'device_not_found') return this.close(ws, ACCESS_ENDED, 'Access ended');
    if (this.attachment(ws).mustLift) return;
    this.mark(ws, { mustLift: true });
    this.push(ws, { type: 'error', ...failure });
  }

  private async warm(device: string) {
    try {
      (await this.connected(device))?.warm();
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
    const actor = await (token.startsWith(TOKEN_PREFIX) ? verifyIntegration(this.env.DB, token) : this.verify(token, this.env));
    const current = this.attachment(ws).actor;
    if (!actor || actor.kind !== current.kind || actor.id !== current.id) return this.close(ws, TOKEN_EXPIRED, 'Token refused');
    this.mark(ws, { actor });
    if (this.output?.client.socket === this.attachment(ws).socket) this.output.client.actor = actor;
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

  // The phone with the hub on its cable

  private isPhone(ws: WebSocket) {
    return this.ctx.getTags(ws).includes(CABLE);
  }
  private cableOf(link: string) {
    const known = this.cables.get(link);
    if (known) return known;
    const cable = new Cable(link, this.ctx, (phone) => this.ctx.waitUntil(this.unplug(phone, 1011, 'No answer')));
    this.cables.set(link, cable);
    return cable;
  }
  /** Whether the phone with this key is there, and the hub with it. */
  async plugged(link: string) {
    return this.cableOf(link).phone !== undefined;
  }
  /** The phone has the hub ready. Its last socket is the one that counts. */
  private plug({ device, actor }: Client): Response {
    const cable = this.cableOf(actor.id);
    const before = cable.phone;
    if (before) this.close(before, 1000, 'Another one opened');
    cable.drop(before);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [CABLE]);
    pair[1].serializeAttachment({ device, link: actor.id, n: 0, heardAt: cable.heardAt } satisfies Phone);
    pair[1].send(JSON.stringify({ type: 'clock', at: Date.now() } satisfies CableClock));
    // It also closes this one, when its key went while it was being checked.
    this.ctx.waitUntil(this.refresh(device));
    // The one before may have gone without hearing the last stop.
    if (this.shown.stopUnconfirmed) this.ctx.waitUntil(this.release(device));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  /** The socket of the phone is over. A running output ends now, unless the phone already has another. */
  private async unplug(ws: WebSocket, code: number, reason: string) {
    this.close(ws, code, reason);
    const { device, link } = phoneOn(ws);
    const cable = this.cableOf(link);
    if (cable.phone) return;
    cable.drop(ws);
    const out = this.output;
    // A pulse that is being checked or sent finds out by itself, and its sender is told.
    const ends = out?.link === link && out.nextAt !== Infinity;
    await Promise.all([ends && this.finish(out, { error: 'send_failed', detail: NOT_CONNECTED }), this.refresh(device)]);
  }

  // Helpers

  /**
   * A hold needs a live token. A one-shot was authorised when it was sent, so only the grant or the invitation
   * can end it: a sign-in token lasts a minute, less than what an owner may ask for.
   */
  private permissionOf({ actor, device, socket }: Client) {
    return access(this.env.DB, socket === null ? { ...actor, expires: NEVER } : actor, device);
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
    return { type: 'state', simulated: this.simulated, ...this.shown, busy, warning: this.output?.warning ?? false };
  }
  private push(ws: WebSocket, frame: LiveFrame) {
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
    try {
      this.simulated = (await linkOf(this.env.DB, device)) === null;
    } catch {
      /* Keep the last known answer. */
    }
    await Promise.all(
      sockets.map(async (ws) => {
        const client = this.attachment(ws);
        const { actor } = client;
        if (actor.expires <= Date.now()) return this.close(ws, TOKEN_EXPIRED, 'Token expired');
        try {
          if (!canView(await access(this.env.DB, actor, device))) return this.close(ws, ACCESS_ENDED, 'Access ended');
        } catch {
          return this.close(ws, 1011, 'State unavailable');
        }
        this.push(ws, this.frame(client));
      }),
    );
  }
  private async save() {
    const out = this.output;
    const saved: Saved = { output: null, shown: this.shown, lastCommandAt: this.lastCommandAt, simulated: this.simulated };
    if (this.stopping)
      saved.shown = { ...this.shown, mode: null, requestedLevel: 0, acknowledgedLevel: 0, stopUnconfirmed: true };
    if (out) {
      const { driver: _, logged: __, ...plain } = out;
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

  // History

  /** A pulse reached the device. A new mode is a new use, so nobody can hide a shock behind a vibration. */
  private note(out: Output, spaceId: string, { mode, intensity }: DriverCommand, left: number) {
    const { client, use: before, logged } = out;
    if (before?.mode === mode) return void (before.peak = Math.max(before.peak, intensity));
    const use: Use = (out.use = { row: null, mode, from: intensity, peak: intensity, since: out.sentAt });
    // How long a hold takes is known when it ends.
    const command = { mode, intensity, ...(client.socket === null && { durationMs: left }) };
    const outcome = this.simulated ? 'simulated' : 'sent';
    out.logged = (async () => {
      await logged;
      if (before) await this.endUse(before, use.since);
      use.row = await this.log(client, spaceId, command, outcome);
      this.tellPhones(client.device);
    })();
  }

  /** Ends the use of an output that was just taken off. */
  private async settle(out: Output, sending: Promise<DriverResult> | null) {
    const ended = Math.min(Date.now(), out.endsAt);
    // The answer to a pulse still on its way may begin the use, or raise it.
    await sending;
    await out.logged;
    const { use, warned } = out;
    if (use) await this.endUse(use, warned?.at ?? ended);
    // They let go before the shock, and what was felt last is the warning.
    if (warned) await this.log(out.client, warned.spaceId, { mode: 'vibrate', intensity: warned.intensity, durationMs: WARNING.durationMs }, this.simulated ? 'simulated' : 'sent');
    if (warned || (use && use.peak > use.from)) this.tellPhones(out.client.device);
  }

  /** Writes how high it went and how long it took. */
  private async endUse({ row, mode, peak, since }: Use, ended: number) {
    if (row === null) return;
    const command = { mode, intensity: peak, durationMs: Math.max(0, ended - since) };
    try {
      await this.env.DB.prepare('UPDATE audit_log SET command=? WHERE id=?').bind(JSON.stringify(command), row).run();
    } catch (error) {
      console.error('audit_log', error);
    }
  }

  /** The notification says who used the device last. The first use shows at once, and the last of many soon after. */
  private tellPhones(device: string) {
    if (this.telling !== undefined) return;
    const tell = () => {
      this.telling = undefined;
      this.toldAt = Date.now();
      this.ctx.waitUntil(phonesOf(this.env, device).then((phones) => wake(this.env, phones)).catch((error) => console.error('push', error)));
    };
    const early = this.toldAt + TELL_EVERY_MS - Date.now();
    if (early > 0) this.telling = setTimeout(tell, early);
    else tell();
  }

  /** Answers with the row. Losing one must never break an output or a stop. */
  private async log(client: Client, spaceId: string, command: object, outcome: string): Promise<number | null> {
    const { actor } = client;
    const person = actor.kind === 'member' ? actor.id : actor.kind === 'guest' ? null : actor.userId;
    try {
      const { meta } = await this.env.DB.prepare(
        `INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome,app,who,name) SELECT ?1,?2,?3,?4,?5,?6,?7,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.kind') WHEN ?8=s.ownerId THEN 'owner' ELSE 'member' END,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.name') ELSE m.name END
        FROM (SELECT 1) LEFT JOIN spaces s ON s.id=?2 LEFT JOIN members m ON m.spaceId=?2 AND m.userId=?8 LEFT JOIN invitations i ON i.id=?9`,
      )
        .bind(Date.now(), spaceId, client.device, auditActor(client), JSON.stringify(command), outcome, actor.kind === 'integration' ? actor.name : null, person, actor.id)
        .run();
      return meta.last_row_id;
    } catch (error) {
      console.error('audit_log', error);
      return null;
    }
  }
}
