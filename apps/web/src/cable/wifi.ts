// Gives the hub with OpenShock on a USB cable its Wi-Fi networks, and this server as its own. The passwords and the secret of the
// hub go to the hub and nowhere else: not to storage, the console or an error, and the passwords not to the server either.
import { z } from 'zod';
import { ApiError, type ApiClient } from '../api/client';
import { Explained } from '../api/errors';
import { Begun, ownSpace } from '../api/made';
import { t } from '../ui/language';
import type { Asked, Hub, HubInfo } from './hub';
import { freeName } from './match';

/** It starts again, looks for the network, and tries the server every 20 s at most. */
const ONLINE_MS = 60_000;
const LOOK_MS = 2000;
const NO_ANSWER = t('El hub no responde.', 'The hub is not answering.');
/** The hub has room for a line of 4096, and throws a longer one away. */
const LONGEST = 4000;

export type Talk = Pick<Hub, 'says' | 'set'>;

// On its cable

/** One that the hub has, as it said it. Besides these it knows how the network is protected and which antenna it was on. */
const SavedSchema = z.looseObject({ id: z.int(), ssid: z.string(), password: z.string() });
/** Without an `id` it is new. */
export type Network = { ssid: string; password: string; id?: number };

const ask = async (talk: Talk, what: Asked) => {
  const value = await talk.says(what);
  if (value === null) throw new Explained(NO_ANSWER);
  return value;
};
/** The networks that it has. Whoever shows them shows their names alone. */
export async function networksOf(talk: Talk): Promise<Network[]> {
  const said = await ask(talk, 'Networks');
  try {
    // It arrived one letter for each byte.
    return z.array(SavedSchema).parse(JSON.parse(new TextDecoder().decode(Uint8Array.from(said, (letter) => letter.charCodeAt(0)))));
  } catch {
    // Its message would have the passwords in it.
    throw new Explained(NO_ANSWER);
  }
}
/** With one more. The same name is the same network, with another password. */
export const withNetwork = (networks: readonly Network[], { ssid, password }: Network): Network[] =>
  networks.some((one) => one.ssid === ssid) ? networks.map((one) => (one.ssid === ssid ? { ssid, password, ...(one.id && { id: one.id }) } : one)) : [...networks, { ssid, password }];

/** What the hub had and has to stay: its settings go in whole, and what is left out goes back to how it came. */
export async function keptBy(talk: Talk) {
  // One after the other: it has little room for what it did not read yet.
  const rf = { txPin: Number(await ask(talk, 'RmtPin')), keepAliveEnabled: (await ask(talk, 'KeepAlive')) === 'true' };
  const estop = { enabled: (await ask(talk, 'EStopEnabled')) === 'true', gpioPin: Number(await ask(talk, 'EStopPin')) };
  return { rf, estop, hostname: await ask(talk, 'Hostname') };
}
/** The hub throws away every byte that is not printable ASCII. */
const ascii = (value: object) => JSON.stringify(value).replace(/[\x7f-\uffff]/g, (letter) => '\\u' + letter.charCodeAt(0).toString(16).padStart(4, '0'));

export type OwnServer = { domain: string; secret: string };
/** The hub starts again with these networks and this server. */
export async function tellHub(talk: Talk, { hostname, ...kept }: Awaited<ReturnType<typeof keptBy>>, networks: readonly Network[], { domain, secret }: OwnServer) {
  const free = Array.from({ length: 255 }, (_, i) => i + 1).filter((id) => !networks.some((one) => one.id === id));
  const credentials = networks.map(({ id = free.shift(), ...one }) => ({ id, ...one }));
  const settings = ascii({ ...kept, wifi: { hostname, credentials }, backend: { domain, authToken: secret } });
  if (settings.length > LONGEST) throw new Explained(t('Son demasiadas redes.', 'That is too many networks.'));
  if (!(await talk.set(settings))) throw new Explained(t('El hub no ha guardado las redes.', 'The hub did not save the networks.'));
}
/** Why it is on none of its networks, or null when it is on one. */
async function whyNotJoined(talk: Talk, networks: readonly Network[]) {
  const joined = await talk.says('WiFiInfo|Connected');
  return joined === null ? NO_ANSWER : joined === 'true' ? null : notJoined(networks);
}
/** Waits until it is on one of them. */
export async function joins(talk: Talk, networks: readonly Network[]) {
  const until = performance.now() + ONLINE_MS;
  for (let why = await whyNotJoined(talk, networks); why; why = await whyNotJoined(talk, networks)) {
    if (performance.now() >= until) throw new Explained(why);
    await new Promise((next) => setTimeout(next, LOOK_MS));
  }
}
const notJoined = (networks: readonly Network[]) =>
  networks.length > 1
    ? t('El hub no entra en ninguna red. Comprueba los nombres y las contraseñas.', 'The hub cannot join any network. Check their names and passwords.')
    : t('El hub no entra en la red. Comprueba el nombre y la contraseña.', 'The hub cannot join the network. Check its name and password.');

// On the server

/** A hub that the server knows. */
export type OwnHub = { spaceId: string; id: string; label: string };

/** Waits until it comes with the last secret that it was given. False when `left` says that nobody waits any more. When it does not come it fails, and says why. */
export async function comes(api: ApiClient, { spaceId, id }: OwnHub, left: () => boolean, why: () => Promise<string>) {
  const until = performance.now() + ONLINE_MS;
  while (!left()) {
    let failed: unknown = null;
    const view = await api.hubView(spaceId, id).catch((e) => void (failed = e));
    // One that is there all that time came with it, and somebody asked for yet another one meanwhile.
    if (view?.online && (!view.pending || performance.now() >= until)) return true;
    // It was removed meanwhile, or this person is not signed in any more.
    const isOver = failed instanceof ApiError && [401, 403, 404].includes(failed.status);
    if (failed && (isOver || performance.now() >= until)) throw failed;
    if (performance.now() >= until) throw new Explained(await why());
    await new Promise((next) => setTimeout(next, LOOK_MS));
  }
  return false;
}
const NO_SERVER = t('El hub tiene Wi-Fi, pero no llega al servidor.', 'The hub has Wi-Fi, but it does not reach the server.');

/** One visit to that step, with as many tries as it takes. */
export class WifiRun {
  private readonly begun: Begun;
  private running: Promise<unknown> = Promise.resolve();
  /** Somebody left, so nothing else is begun. */
  private left = false;
  private readonly isNew: boolean;
  /** Every try of this visit has the same. */
  private secret = '';
  constructor(
    private readonly api: ApiClient,
    /** The one that gets other networks. Without it a new one is made, the same for every try. */
    private hub: OwnHub | null,
    /** Where a new one goes. */
    private readonly spaceId?: string,
  ) {
    this.begun = new Begun(api);
    this.isNew = hub === null;
  }

  /** Answers once the hub is connected to the server, or null when somebody left. The port has to stay open meanwhile, which is what `hold` does. */
  join(port: { talk: Talk; hold<T>(work: () => Promise<T>): Promise<T> }, name: HubInfo['name'], networks: readonly Network[]): Promise<OwnHub | null> {
    const { talk } = port;
    return this.during(async () => {
      const hub = await port.hold(async () => {
        const kept = await keptBy(talk);
        const made = await this.make(name);
        if (!made) return null;
        await tellHub(talk, kept, networks, { domain: location.host, secret: made.secret });
        this.begun.write({ hubs: [] });
        return made.hub;
      });
      const why = async () => (await whyNotJoined(talk, networks)) ?? NO_SERVER;
      return hub && (await comes(this.api, hub, () => this.left, why)) ? hub : null;
    });
  }
  /** The hub and its new secret, for whoever has the cable. Null when somebody left. One that is there keeps the one before until it comes with this. */
  give(name: HubInfo['name']) {
    return this.during(() => this.make(name));
  }
  private during<T>(work: () => Promise<T>) {
    const mine = work();
    this.running = mine.catch(() => {});
    return mine;
  }
  private async make(name: HubInfo['name']) {
    const hub = (this.hub ??= await this.name(name));
    if (this.isNew) await this.begun.open();
    if (this.left) return null;
    if (this.isNew) this.begun.write({ hubs: [{ space: hub.spaceId, id: hub.id, at: Date.now() }] });
    this.secret ||= (await this.api.makeHub(hub.spaceId, hub.id, hub.label)).secret;
    return this.left ? null : { hub, secret: this.secret };
  }
  private async name(name: HubInfo['name']): Promise<OwnHub> {
    const spaceId = this.spaceId ?? (await ownSpace(this.api));
    const taken = (await this.api.connections(spaceId)).filter((one) => one.hub).map(({ label }) => label);
    return { spaceId, id: crypto.randomUUID(), label: freeName(taken, name) };
  }

  /** Somebody left. What is on its way to the hub gets there first, and a hub that never got its settings goes. */
  async undo() {
    this.left = true;
    await this.running;
    return this.begun.end();
  }
}
