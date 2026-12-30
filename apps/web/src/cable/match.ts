// Which device of this person is each shocker of a hub on USB. Whatever is not certain is a question for them, and never a
// guess: a wrong answer would send what is meant for one shocker to another.
import { HIGHEST_RADIO, type DriverKind, type Radio, type ShockerModel } from '@concurrent/core';
import type { Device } from '../api/client';
import type { HubInfo } from './hub';

/** What there is to set up. A hub with OpenShock does not know its shockers. */
export type SetUp = { firmware: 'pishock'; name: HubInfo['name']; shockers: readonly number[] } | { firmware: 'openshock'; name: HubInfo['name'] };
/** A device of this person. */
export type Mine = Pick<Device, 'id' | 'name' | 'kind' | 'shocker' | 'ways'>;
/** For each OpenShock, how its account or another phone or computer calls it, or null when none says it. */
export type Radios = Readonly<Record<string, Radio | null>>;
/** A device, and how the hub calls its shocker. Only with OpenShock it has a model, and a number that goes by radio. */
export type Pair = { device: string; shocker: number; model?: ShockerModel | undefined };

/** The one of the shockers that PiShock sells. */
export const USUAL: ShockerModel = 'caixianlin';
/** For a shocker that is about to be paired, which learns it. No other of this person has it. */
export function newRadio(taken: ReadonlyArray<number | null | undefined>): Radio {
  while (true) {
    const shocker = crypto.getRandomValues(new Uint16Array(1))[0]!;
    if (shocker > 0 && !taken.includes(shocker)) return { shocker, model: USUAL };
  }
}

export type Question =
  /** A hub with PiShock has it. `maybe` are the devices that it could be, and none of them is certain. */
  | { shocker: number; maybe: string[] }
  /** It could be on a hub with OpenShock. Without a `radio` its shocker has to be paired. */
  | { device: string; radio: Radio | null };
export type Plan = {
  /** Put together without asking anybody. */
  sure: Pair[];
  /** Already set up here. */
  here: Pair[];
  /** Of the other firmware, and with a number that fits: the hub may have changed. That is no proof, so the person says it. */
  flashed: Array<{ device: string; shocker: number | null }>;
  ask: Question[];
  /** The shocker of the device that it is about, when this hub does not have it. */
  lacks?: number;
};

export const has = (device: Pick<Mine, 'ways'>, way: 'usb' | 'wifi') => device.ways.some((one) => one.way === way);
/** Its Wi-Fi is a hub that has this server as its own. */
export const hubWay = ({ ways }: Device) => ways.some(({ hub }) => hub);
/** With an account next to it, the account says how its shocker is called. */
export const canPair = (device: Device) => device.kind === 'openshock' && (hubWay(device) || (has(device, 'usb') && !has(device, 'wifi')));
const isOf = (kind: DriverKind, { model }: Pick<Pair, 'model'>) => (model === undefined) === (kind === 'pishock');

/** What this browser wrote down of the devices whose change of firmware did not end. */
export type Was = Readonly<Record<string, Omit<Pair, 'device'>>>;
/** One that has a way by now has its number from there. */
export const wasOf = (was: Was, device: Pick<Mine, 'id' | 'ways'> | undefined) => (device && !device.ways.length && was[device.id]) || null;

/** `known` is what this browser has a key for, and `only` the one device that it is about. What is in `was` is never certain. */
export function planFor(hub: SetUp, devices: readonly Mine[], radios: Radios, known: readonly Pair[], only?: string, was: Was = {}): Plan {
  const keyOf = (d: Mine) => known.find((key) => key.device === d.id && isOf(d.kind, key));
  const numberOf = (d: Mine) => radios[d.id]?.shocker ?? d.shocker ?? keyOf(d)?.shocker ?? null;
  const lastOf = (d: Mine) => numberOf(d) ?? wasOf(was, d)?.shocker ?? null;
  /** A key for the number that it had before counts for nothing, and neither does one for a shocker of another hub. */
  const here = devices.flatMap((d) => {
    const key = d.kind === hub.firmware && keyOf(d);
    return key && key.shocker === numberOf(d) && (hub.firmware === 'openshock' || hub.shockers.includes(key.shocker)) ? [key] : [];
  });
  const mine = devices.filter((d) => d.kind === hub.firmware);
  const others = devices.filter((d) => d.kind !== hub.firmware);
  const nothing: Plan = { sure: [], here, flashed: [], ask: [] };
  const about = only === undefined ? undefined : devices.find((d) => d.id === only);

  if (hub.firmware === 'openshock') {
    const flashed = others.flatMap((d) => {
      const shocker = lastOf(d);
      const fits = shocker === null ? d === about : shocker <= HIGHEST_RADIO;
      return fits && (!about || d === about) ? [{ device: d.id, shocker }] : [];
    });
    const left = mine.filter((d) => !here.some((key) => key.device === d.id) && (!about || d === about));
    /** Its hub may be this one with another firmware: PiShock does not reach it, or it was on this computer. */
    const mayBe = (d: Mine) => !has(d, 'wifi') || keyOf(d) !== undefined;
    const [one, ...more] = left;
    const radio = one && radios[one.id];
    if (radio && !more.length && (about || (mine.length === 1 && !known.some((key) => key.model !== undefined) && !others.some(mayBe))))
      return { ...nothing, sure: [{ device: one.id, ...radio }] };
    return { ...nothing, flashed, ask: left.map((d) => ({ device: d.id, radio: radios[d.id] ?? null })) };
  }

  const plan = nothing;
  /** The one that it was opened from may have had the other firmware. */
  const unknown = [...mine, ...others.filter((d) => d === about)].filter((d) => numberOf(d) === null);
  for (const shocker of hub.shockers) {
    if (here.some((key) => key.shocker === shocker)) continue;
    const same = mine.filter((d) => numberOf(d) === shocker);
    if (same.length === 1) plan.sure.push({ device: same[0]!.id, shocker });
    else plan.ask.push({ shocker, maybe: (same.length ? same : unknown).map((d) => d.id) });
    if (!same.length) plan.flashed.push(...others.filter((d) => lastOf(d) === shocker).map((d) => ({ device: d.id, shocker })));
  }
  if (!about) return plan;
  const number = numberOf(about);
  const isHere = here.some((key) => key.device === about.id);
  return {
    here,
    sure: plan.sure.filter((pair) => pair.device === about.id),
    flashed: plan.flashed.filter((one) => one.device === about.id),
    ask: plan.ask.flatMap((one) => ('maybe' in one && one.maybe.includes(about.id) ? [{ ...one, maybe: [about.id] }] : [])),
    ...(number !== null && !isHere && !hub.shockers.includes(number) && { lacks: number }),
  };
}

/** The first of `Collar`, `Collar 2`… that is free. */
export function freeName(taken: readonly string[], name: string) {
  const used = new Set(taken.map((one) => one.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const next = n === 1 ? name : `${name} ${n}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}
