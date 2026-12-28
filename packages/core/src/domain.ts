import { z } from 'zod';

const id = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(128);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
/** The longest time between two warnings, in seconds. */
export const MAX_WARN = 86_400;
const windowSchema = z
  .strictObject({
    day: z.int().min(0).max(6),
    start: clock,
    end: clock,
  })
  .refine((w) => w.start !== w.end, 'Window endpoints must differ');

/**
 * A short vibration goes before a shock, at most once every this many seconds. 0 is before every shock. Where it can be
 * left out, there is none.
 */
export const WarnSchema = z.int().min(0).max(MAX_WARN);
export const GrantSchema = z.strictObject({
  view: z.boolean(),
  vibrate: z.boolean(),
  sound: z.boolean(),
  shock: z.boolean(),
  maxIntensity: z.int().min(0).max(100),
  /** Seconds without a break. Null is no limit, and 0 lets nothing through. */
  maxDuration: z.number().nonnegative().nullable(),
  cooldown: z.number().nonnegative(),
  schedule: z.array(windowSchema).optional(),
  games: z.boolean(),
  webhooks: z.boolean(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  /** The owner can hold all of this back for a while without changing it. */
  paused: z.boolean().optional(),
  /** The owner wants a vibration before the shocks of this person. */
  warn: WarnSchema.optional(),
});
export const CommandSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('stop') }),
  z.strictObject({
    mode: z.enum(['vibrate', 'sound', 'shock']),
    intensity: z.int().min(0).max(100),
    durationMs: z.int().positive(),
    /** A vibration before a shock, for whoever sends it to choose. It never makes one that the owner wants rarer. */
    warn: WarnSchema.optional(),
  }),
]);
export const DeviceSchema = z.strictObject({
  id,
  name,
  spaceId: id,
  kind: z.enum(['pishock', 'openshock']),
});
export const SpaceSchema = z.strictObject({ id, name, ownerId: id });
export const MemberSchema = z.strictObject({ spaceId: id, userId: id, name: name.nullable().optional() });
/**
 * `member` is a link for one person, who keeps the access in their own account. `guest` is a public link: anyone who
 * has it gets in, without an account, for as long as it exists. `key` is for a program, which sends it as its token.
 * `name` is what the owner calls the person, the link or the program.
 */
export const InvitationSchema = z.strictObject({
  kind: z.enum(['member', 'guest', 'key']),
  name: name.optional(),
  grant: GrantSchema.extend({
    vibrate: z.boolean().default(false),
    sound: z.boolean().default(false),
    shock: z.boolean().default(false),
  }),
  devices: z.array(id).min(1).max(50),
});
/** Letters and digits nobody confuses when they read a code aloud: no I, L, O or U. */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** An invitation code as the Worker writes it, XXXX-XXXX-XXXX, from what someone typed. Null when it cannot be one. */
export function invitationCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(code) ? code.replace(/(.{4})(?=.)/g, '$1-') : null;
}
export type Grant = z.infer<typeof GrantSchema>;
export type Command = z.infer<typeof CommandSchema>;
export type Device = z.infer<typeof DeviceSchema>;
export type Space = z.infer<typeof SpaceSchema>;
export type Member = z.infer<typeof MemberSchema>;
export type Invitation = z.infer<typeof InvitationSchema>;

export type DriverKind = Device['kind'];
export type DriverCommand = Omit<Exclude<Command, { mode: 'stop' }>, 'warn'>;
export type DriverMode = DriverCommand['mode'];
export type DriverResult = { ok: true } | { ok: false; error: string };
/** `null` when the provider has no way to say. */
export type DriverStatus = { online: boolean | null };
/**
 * How a session feeds a provider. Every output is a chain of short pulses, so it ends within one pulse
 * even when the provider ignores a stop.
 */
export type PulseTiming = {
  /** The provider rejects anything shorter. */
  minMs: number;
  /** Length of each pulse. */
  pulseMs: number;
  /** Time between the start of one pulse and the start of the next. */
  renewMs: number;
  /** Time each request takes from the provider's budget. A new level waits for it, a stop never does. */
  changeMs: number;
};
export interface DeviceDriver {
  readonly kind: DriverKind;
  /** Can change between commands, when the driver finds a faster way to the provider or loses it. */
  readonly timing: PulseTiming;
  send(command: DriverCommand): Promise<DriverResult>;
  stop(): Promise<DriverResult>;
  /** Gets ready for a command that may come soon. Sends nothing to the device. */
  warm(): void;
  /**
   * Called every few seconds while the device is worn and quiet, so that the first command finds everything awake.
   * It must not be felt. Absent when there is nothing to keep, or when the hub does it by itself.
   */
  keepAwake?(): void;
  status(): Promise<DriverStatus>;
}

/**
 * Minimal fetch signature compatible with Cloudflare Workers and standard Fetch API.
 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface DriverDependencies {
  fetch?: FetchLike;
  /** Provider address, for self-hosted servers and tests. */
  baseUrl?: string;
}

/** How long someone may keep an output going, in milliseconds. */
export const longestMs = ({ maxDuration }: Pick<Grant, 'maxDuration'>) => (maxDuration === null ? Infinity : Math.floor(maxDuration * 1000));

/** The one that warns most often, or undefined when nobody wants a warning. */
export function strictestWarn(...all: (number | null | undefined)[]): number | undefined {
  const wanted = all.filter((every) => every != null);
  return wanted.length ? Math.min(...wanted) : undefined;
}

function inSchedule(schedule: NonNullable<Grant['schedule']>, now: number): boolean {
  const utc = new Date(now);
  const day = utc.getUTCDay();
  const time = utc.toISOString().slice(11, 16);
  return schedule.some((w) =>
    w.start < w.end
      ? w.day === day && time >= w.start && time < w.end
      : (w.day === day && time >= w.start) || ((w.day + 1) % 7 === day && time < w.end),
  );
}

const DAY = 1440;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clockAt = (minute: number) => new Date((minute % DAY) * 60_000).toISOString().slice(11, 16);
/** The weekly windows inside both. A window lasts less than a day, so each piece of one is a window too. */
function commonWindows(a: NonNullable<Grant['schedule']>, b: NonNullable<Grant['schedule']>) {
  const span = ({ day, start, end }: (typeof a)[number]) => ({ from: day * DAY + minutes(start), length: (minutes(end) - minutes(start) + DAY) % DAY });
  return a.map(span).flatMap((x) =>
    b.map(span).flatMap((y) =>
      // A window of Saturday night also reaches the start of the week.
      [-7 * DAY, 0, 7 * DAY].flatMap((week) => {
        const from = Math.max(x.from, y.from + week);
        const to = Math.min(x.from + x.length, y.from + week + y.length);
        return from < to ? [{ day: Math.floor(from / DAY) % 7, start: clockAt(from), end: clockAt(to) }] : [];
      }),
    ),
  );
}
/** What both grants allow. */
export function meet(a: Grant, b: Grant): Grant {
  const both = (key: 'view' | 'vibrate' | 'sound' | 'shock' | 'games' | 'webhooks') => a[key] && b[key];
  const longest = Math.min(a.maxDuration ?? Infinity, b.maxDuration ?? Infinity);
  const schedule = a.schedule && b.schedule ? commonWindows(a.schedule, b.schedule) : (a.schedule ?? b.schedule);
  const warn = strictestWarn(a.warn, b.warn);
  const expiresAt = [a.expiresAt, b.expiresAt].filter((at) => at !== undefined).sort((x, y) => Date.parse(x) - Date.parse(y))[0];
  return {
    view: both('view'),
    vibrate: both('vibrate'),
    sound: both('sound'),
    shock: both('shock'),
    games: both('games'),
    webhooks: both('webhooks'),
    maxIntensity: Math.min(a.maxIntensity, b.maxIntensity),
    maxDuration: longest === Infinity ? null : longest,
    cooldown: Math.max(a.cooldown, b.cooldown),
    ...(schedule && { schedule }),
    ...(expiresAt && { expiresAt }),
    ...((a.paused || b.paused) && { paused: true }),
    ...(warn !== undefined && { warn }),
  };
}

/** Who is asking, and whether anyone is wearing the device. Not even its owner can send anything while nobody is. */
export type Standing = { grant: Grant; owner: boolean; worn: boolean };
export function checkCommand(
  { grant, owner, worn }: Standing,
  command: Command,
  now: number,
  lastCommandAt: number | null,
): { allowed: true; clamped: Command } | { allowed: false; reason: string } {
  if (command.mode === 'stop')
    return grant.view || grant.vibrate || grant.sound || grant.shock || owner
      ? { allowed: true, clamped: command }
      : { allowed: false, reason: 'view_required' };
  if (!worn) return { allowed: false, reason: 'not_worn' };
  if (owner)
    return {
      allowed: true,
      clamped: { ...command, intensity: Math.min(100, command.intensity) },
    };
  if (grant.paused) return { allowed: false, reason: 'paused' };
  if (!grant[command.mode] || grant.maxIntensity === 0) return { allowed: false, reason: 'mode_denied' };
  if (grant.expiresAt && now >= Date.parse(grant.expiresAt)) return { allowed: false, reason: 'expired' };
  if (grant.schedule && !inSchedule(grant.schedule, now))
    return { allowed: false, reason: 'outside_schedule' };
  if (lastCommandAt !== null && now - lastCommandAt < grant.cooldown * 1000)
    return { allowed: false, reason: 'cooldown' };
  return {
    allowed: true,
    clamped: {
      ...command,
      intensity: Math.min(grant.maxIntensity, command.intensity),
      durationMs: Math.min(command.durationMs, longestMs(grant)),
    },
  };
}

/** The vibration before a shock: how strong, how long, and how long after it the shock goes. */
export const WARNING = { intensity: 50, durationMs: 500, leadMs: 1000 } as const;
/** Shocks of one output closer together than this, such as those of a rhythm, are one, with one warning at most. */
export const ONE_SHOCK_MS = 3000;
/**
 * How strong the vibration before this shock is, or null when none is due. `asked` is what the sender chose, and stays
 * under their limit. What the owner wants does not, so that it is always felt. `sinceMs` is since the last shock of the
 * same person that had one.
 */
export function warningLevel({ grant, owner }: Pick<Standing, 'grant' | 'owner'>, asked: number | undefined, sinceMs: number): number | null {
  const due = (every: number | undefined) => every !== undefined && sinceMs >= every * 1000;
  if (!owner && due(grant.warn)) return WARNING.intensity;
  if (!due(asked)) return null;
  return owner ? WARNING.intensity : Math.min(WARNING.intensity, grant.maxIntensity);
}

export const HEARTBEAT_MS = 1500;
export function effectiveLevel(
  session: { requestedLevel: number; lastHeartbeatAt: number | null },
  now: number,
): number {
  const age = session.lastHeartbeatAt === null ? Infinity : now - session.lastHeartbeatAt;
  return age >= 0 && age < HEARTBEAT_MS ? session.requestedLevel : 0;
}

const words = ['calma', 'leve', 'suave', 'firme', 'intenso'] as const;
export type LevelWord = (typeof words)[number];
export function levelWord(level: number, cap: number): LevelWord {
  if (level <= 0 || cap <= 0) return 'calma';
  const ratio = Math.min(level, cap) / cap;
  return words[Math.ceil(ratio * (words.length - 1))] ?? 'calma';
}

