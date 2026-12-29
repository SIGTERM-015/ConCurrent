// What the steps of Add make on the server: devices, hubs, and the keys of a hub on USB. Each is made right before it is
// connected, and when that fails it goes away again, so that who leaves in the middle leaves nothing behind.
import type { DriverKind } from '@concurrent/core';
import { z } from 'zod';
import { t } from '../ui/language';
import { storedJson } from '../ui/stored';
import { ApiError, type ApiClient, type Device } from './client';

/** Where a new device goes. Asked every time, so a second try after a lost answer does not make a second space. */
export async function ownSpace(api: ApiClient): Promise<string> {
  const { actor, spaces } = await api.me();
  return (spaces.find((s) => s.ownerId === actor.id) ?? (await api.createSpace(t('Mi espacio', 'My space')))).id;
}

const SavedSchema = z.object({
  /** Whose they are. Another account in this browser leaves them alone. */
  userId: z.string(),
  /** With the name that they were made with. */
  devices: z.array(z.object({ id: z.string(), name: z.string() })),
  /** Written down before they are asked for, so this side says their ids. */
  keys: z.array(z.object({ device: z.string(), id: z.string(), at: z.number() })),
  /** The same for the hubs that do not have their settings yet. */
  hubs: z.array(z.object({ space: z.string(), id: z.string(), at: z.number() })).default([]),
});
type Saved = z.infer<typeof SavedSchema>;

/** Each set-up writes under a name of its own, and only whoever has the lock with that name reads or changes it. */
const PREFIX = 'concurrent-unfinished-';
function allSaved(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
  } catch {
    return [];
  }
}
const storedAt = (at: string) => storedJson(at, SavedSchema.nullable(), null);

/** What was asked for may still get to the server after its page is gone. By then it did, or never will. */
const LATE_MS = 600_000;
/** One that is not there any more is gone all the same. */
const whyGone = (e: unknown) => {
  if (!(e instanceof ApiError && e.status === 404)) throw e;
  return e.code;
};

/**
 * What one set-up began and did not end, for when its page goes away or the network does. It never holds a secret. The
 * page has the lock until the set-up is over, so whoever gets it knows that nobody goes on with this.
 */
export class Begun {
  private over: (() => void) | null = null;
  constructor(
    private readonly api: ApiClient,
    private readonly at = PREFIX + crypto.randomUUID(),
    private saved: Saved = { userId: '', devices: [], keys: [], hubs: [] },
  ) {}

  /** Before anything is made. What others left goes first, but for the devices that somebody chose now. */
  async open(chosen: readonly string[] = []) {
    if (this.over) return;
    this.saved.userId = (await this.api.me()).actor.id;
    await takeLeft(this.api, this.saved.userId, chosen);
    if (!('locks' in navigator)) return void (this.over = () => {});
    await new Promise<void>((held, failed) => {
      navigator.locks.request(this.at, () => new Promise<void>((over) => ((this.over = over), held()))).catch(failed);
    });
  }

  get devices() {
    return this.saved.devices;
  }
  get keys() {
    return this.saved.keys;
  }
  get hubs() {
    return this.saved.hubs;
  }
  write(what: Partial<Pick<Saved, 'devices' | 'keys' | 'hubs'>>) {
    this.saved = { ...this.saved, ...what };
    storedAt(this.at).write(this.devices.length || this.keys.length || this.hubs.length ? this.saved : null);
  }

  /** The keys that nobody got. True when there was one. */
  async takeBackKeys() {
    let gone = false;
    for (const one of this.keys) {
      const missing = await this.api.revokeKey(one.device, one.id).then(() => null, whyGone);
      if (!missing || missing === 'device_not_found' || Date.now() - one.at >= LATE_MS) this.write({ keys: this.keys.filter((other) => other !== one) });
      gone ||= !missing;
    }
    return gone;
  }
  /** The hubs that never got their settings. One that was connected did, although nobody heard it. */
  private async takeBackHubs() {
    // The Android app may have done it for this page meanwhile: `forgetHub`.
    this.saved.hubs = storedAt(this.at).read()?.hubs ?? this.hubs;
    for (const one of this.hubs) {
      const view = await this.api.hubView(one.space, one.id).catch((e) => void whyGone(e));
      if (view && !view.online && view.firmware === null) await this.api.deleteConnection(one.space, one.id).catch(whyGone);
      if (view || Date.now() - one.at >= LATE_MS) this.write({ hubs: this.hubs.filter((other) => other !== one) });
    }
  }
  /** Also the hubs, and the devices, but for those that are of use to somebody by now. True when something of a device went. */
  async takeBack(chosen: readonly string[] = []) {
    let gone = await this.takeBackKeys();
    await this.takeBackHubs();
    // With nothing left, nothing is kept.
    this.write({});
    if (!this.devices.length) return gone;
    const there = await this.api.devices();
    for (const one of this.devices) {
      const device = there.find((d) => d.id === one.id);
      if (device && !chosen.includes(one.id) && (await isAsMade(this.api, device, one.name))) {
        await this.api.deleteDevice(one.id).catch(whyGone);
        gone = true;
      }
      this.write({ devices: this.devices.filter((other) => other !== one) });
    }
    return gone;
  }
  /** The set-up is over. What cannot be taken back now is taken back by the next visit. */
  async end() {
    try {
      return await this.takeBack();
    } finally {
      this.over?.();
      this.over = null;
    }
  }
}

/** Without a way, and nobody changed it, used it or let anybody or anything else use it. When that cannot be read it fails, and the device stays. */
async function isAsMade(api: ApiClient, { id, spaceId, owner, ways, lastUse, ...device }: Device, name: string) {
  if (!owner || ways.length || lastUse || device.name !== name || !device.worn || device.paused || device.ownWarn) return false;
  const [people, links, integrations, keys] = await Promise.all([api.people(spaceId), api.links(spaceId), api.integrations(id), api.keys(id)]);
  return !integrations.length && !keys.length && !links.some(({ devices }) => devices.includes(id)) && !people.some((one) => one.kind !== 'owner' && one.devices.some(({ deviceId }) => deviceId === id));
}

/** Takes away what this account left half made in a page that is gone. True when there was something. */
async function takeLeft(api: ApiClient, userId: string, chosen: readonly string[] = []): Promise<boolean> {
  // Without locks nobody knows whether its page is gone.
  if (!('locks' in navigator)) return false;
  let gone = false;
  for (const at of allSaved())
    await navigator.locks
      .request(at, { ifAvailable: true }, async (lock) => {
        const saved = lock && storedAt(at).read();
        if (saved?.userId === userId && (await new Begun(api, at, saved).takeBack(chosen))) gone = true;
      })
      .catch(console.error);
  return gone;
}

/** What the steps that somebody left in this page still take back. True when the page has to read its devices again. */
let leaving = Promise.resolve(false);
export function leave(undo: Promise<boolean>) {
  // One that failed may have changed something.
  const over = undo.catch((e) => (console.error(e), true));
  leaving = Promise.all([leaving, over]).then((all) => all.includes(true));
}
/** For when no steps are open. True when something is not as the page read it. */
export async function cleanUp(api: ApiClient, userId: string): Promise<boolean> {
  const mine = leaving;
  leaving = Promise.resolve(false);
  const changed = await mine;
  return (await takeLeft(api, userId)) || changed;
}

/** The Android app gave this hub its settings, in the place of the page that made it. */
export function forgetHub(id: string) {
  for (const at of allSaved()) {
    const saved = storedAt(at).read();
    if (saved?.hubs.some((one) => one.id === id)) storedAt(at).write({ ...saved, hubs: saved.hubs.filter((one) => one.id !== id) });
  }
}

type Making = { name: string; kind: DriverKind; before: readonly string[]; id?: string };
export class NewDevices {
  /** What each of them is for, in the words of who asks. */
  private readonly making = new Map<string, Making>();
  constructor(
    private readonly api: ApiClient,
    private readonly begun = new Begun(api),
  ) {}

  /** The same one again on a second try. */
  async make(what: string, { name, kind }: { name: string; kind: DriverKind }): Promise<string> {
    await this.begun.open();
    const mine = (await this.api.devices()).filter((d) => d.owner);
    const known = this.making.get(what);
    const there = known && this.find(known, mine);
    if (known && there) {
      if (there.name !== name) await this.api.updateDevice(there.id, { name });
      // One that is connected is not half made any more.
      if (!there.ways.length) this.write(there.id, name);
      Object.assign(known, { name, id: there.id });
      return there.id;
    }
    const now: Making = { name, kind, before: mine.map((d) => d.id) };
    this.making.set(what, now);
    now.id = (await this.api.createDevice(await ownSpace(this.api), { name, kind })).id;
    this.write(now.id, name);
    return now.id;
  }
  private write(id: string, name: string) {
    this.begun.write({ devices: [...this.begun.devices.filter((one) => one.id !== id), { id, name }] });
  }
  /** Also one that the server made and whose answer was lost. */
  private find({ id, name, kind, before }: Making, mine: readonly Device[]) {
    return mine.find((d) => (id ? d.id === id : d.name === name && d.kind === kind && !d.ways.length && !before.includes(d.id)));
  }
  /** It is connected. */
  keep(what: string) {
    const id = this.making.get(what)?.id;
    this.begun.write({ devices: this.begun.devices.filter((one) => one.id !== id) });
  }
  /** Somebody left. True when something went. */
  async undo() {
    const lost = [...this.making.values()].filter((one) => !one.id);
    if (lost.length) {
      // Without a network they cannot be told from the others, and stay in the list, where they can be deleted.
      const mine = (await this.api.devices().catch(() => [])).filter((d) => d.owner);
      for (const one of lost) {
        const there = this.find(one, mine);
        if (there) this.write(there.id, one.name);
      }
    }
    return this.begun.end();
  }
}
