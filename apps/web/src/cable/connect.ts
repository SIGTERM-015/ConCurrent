// What a set-up of a hub on USB does once every shocker has its device: it makes the ones that are new and gives each one a
// key. Both are of use only to whoever has the hub, so what fails halfway is taken back.
import type { DeviceKeyCreated, DriverKind } from '@concurrent/core';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain, Explained } from '../api/errors';
import { Begun, NewDevices } from '../api/made';
import { between, toPair } from './keys';
import { has, type Pair, type Radios } from './match';

/** A shocker and its device: one that is there, or a new one with this name. */
/** `fresh` is one whose shocker has to learn its number. */
export type Choice = Omit<Pair, 'device'> & { fresh?: boolean } & ({ device: string; name?: undefined } | { device?: undefined; name: string });

/** The keys that a set-up makes. One that whoever has the hub does not get is of no use, and is taken back. */
class NewKeys {
  constructor(
    private readonly api: ApiClient,
    private readonly begun: Begun,
    /** What the phone or the browser is called. */
    private readonly name: string,
  ) {}

  make({ device, shocker, model }: Pair) {
    const id = crypto.randomUUID();
    this.begun.write({ keys: [...this.begun.keys, { device, id, at: Date.now() }] });
    return this.api.createKey(device, { id, name: this.name, cable: { shocker, ...(model && { model }) } });
  }
  /** It got there. */
  keep({ id }: DeviceKeyCreated) {
    this.begun.write({ keys: this.begun.keys.filter((one) => one.id !== id) });
  }
}

/** An error about one device, which says which. `cause` is what went wrong. */
export class DeviceError extends Explained {
  constructor(name: string, cause: unknown) {
    super(`${name}: ${explain(cause)}`, { cause });
  }
}

export type Work = {
  /** The firmware of the hub, which is the kind of its devices. */
  kind: DriverKind;
  devices: readonly Device[];
  choices: readonly Choice[];
  /** Goes on although a device did not confirm its stop. */
  force: boolean;
};
/** Who gets the keys: each one at once, or all of them together. */
type Takes = { give?: (pair: Pair, key: { id: string; secret: string }) => void; giveAll?: (keys: Array<Pair & { key: string }>) => void };
export class SetUpRun {
  private readonly begun: Begun;
  private readonly made: NewDevices;
  private readonly keys: NewKeys;
  private running: Promise<unknown> = Promise.resolve();
  /** Somebody left, so nothing else is begun. */
  left = false;
  /** A device lost what it had for the other firmware, which only this run knows until its key is there. */
  private changed = false;
  constructor(
    private readonly api: ApiClient,
    /** What the phone or the browser is called. */
    name: string,
  ) {
    this.begun = new Begun(api);
    this.made = new NewDevices(api, this.begun);
    this.keys = new NewKeys(api, this.begun, name);
  }

  /** Answers with the devices, in the order of the choices. A device that was made stays for the next try, until `undo`. */
  connect(work: Work, to: Takes) {
    const mine = this.doConnect(work, to);
    this.running = mine.catch(() => {});
    return mine;
  }
  private async doConnect({ kind, devices, choices, force }: Work, { give, giveAll }: Takes) {
    const all: Array<{ what: string; pair: Pair; key: DeviceKeyCreated }> = [];
    const keep = ({ what, pair, key }: (typeof all)[number]) => {
      this.keys.keep(key);
      this.made.keep(what);
      between.write(pair.device, null);
    };
    try {
      await this.begun.takeBackKeys();
      if (choices.length) await this.begun.open(choices.flatMap(({ device }) => device ?? []));
      for (const { shocker, model, fresh, device: known, name } of choices) {
        if (this.left) break;
        const what = `${model ?? ''} ${shocker}`;
        const old = devices.find((d) => d.id === known);
        const called = { shocker, ...(model && { model }) };
        try {
          if (old && old.kind !== kind) {
            between.write(old.id, called);
            await this.flash(old, kind, force);
          }
          const pair: Pair = { device: known ?? (await this.made.make(what, { name, kind })), ...called };
          const one = { what, pair, key: await this.keys.make(pair) };
          all.push(one);
          if (fresh) toPair.add(pair.device);
          if (!give) continue;
          // First, so that the next visit never takes back one that is in use.
          keep(one);
          give(pair, one.key);
        } catch (e) {
          throw new DeviceError(old?.name ?? name ?? '', e);
        }
      }
      if (giveAll) {
        // From here on they are the ones of the app, whatever it does with them, and this page may be gone at once.
        all.forEach(keep);
        giveAll(all.map(({ pair, key }) => ({ ...pair, key: key.secret })));
      }
    } catch (e) {
      // What cannot be taken back now is taken back before the next try.
      await this.begun.takeBackKeys().catch(console.error);
      throw e;
    }
    return all.map(({ pair }) => pair.device);
  }

  /** The hub of this one has the other firmware now, so the account and the keys that it had lead nowhere. */
  private async flash(device: Device, kind: DriverKind, force: boolean) {
    this.changed = true;
    if (has(device, 'wifi')) await this.api.unlinkDevice(device.id, force);
    await this.api.updateDevice(device.id, { kind }, force);
  }

  /** Somebody left. What is on its way gets there or fails first, and what got nowhere goes. True when a device is not as it was. */
  async undo() {
    this.left = true;
    await this.running;
    return (await this.made.undo()) || this.changed;
  }
}

export type Owned = { devices: Device[]; radios: Radios };
/** What this person has now, and how each OpenShock is called by radio. */
export async function readMine(api: ApiClient): Promise<Owned> {
  const devices = (await api.devices()).filter((d) => d.owner);
  const radios = devices
    .filter((d) => d.kind === 'openshock')
    .map(async ({ id }) => {
      // An account that cannot be read now says nothing.
      const radio = await api.radio(id).catch((e) => {
        if (e instanceof ApiError) return null;
        throw e;
      });
      return [id, radio] as const;
    });
  return { devices, radios: Object.fromEntries(await Promise.all(radios)) };
}
