// Gives the hub with OpenShock on the USB of this computer a Wi-Fi network, and this server as its own. The password and the
// secret of the hub go to the hub and nowhere else: not to storage, the console or an error, and the password not to the server.
import { ApiError, type ApiClient } from '../api/client';
import { Explained } from '../api/errors';
import { Begun, ownSpace } from '../api/made';
import { t } from '../ui/language';
import type { Computer } from './computer';
import type { Asked, HubInfo } from './hub';
import { freeName } from './match';

/** It starts again, looks for the network, and tries the server every 20 s at most. */
const ONLINE_MS = 60_000;
const LOOK_MS = 2000;
const NO_ANSWER = t('El hub no responde.', 'The hub is not answering.');

export type Network = { ssid: string; password: string };
/** A hub that the server knows. */
export type OwnHub = { spaceId: string; id: string; label: string };
type Port = Pick<Computer, 'talk' | 'hold'>;

/** What the hub had and has to stay: its settings go in whole, and what is left out goes back to how it came. */
async function keptBy({ talk }: Port) {
  const said = async (what: Asked) => {
    const value = await talk.says(what);
    if (value === null) throw new Explained(NO_ANSWER);
    return value;
  };
  // One after the other: it has little room for what it did not read yet.
  const rf = { txPin: Number(await said('RmtPin')), keepAliveEnabled: (await said('KeepAlive')) === 'true' };
  const estop = { enabled: (await said('EStopEnabled')) === 'true', gpioPin: Number(await said('EStopPin')) };
  return { rf, estop, hostname: await said('Hostname') };
}
/** The hub throws away every byte that is not printable ASCII. */
const ascii = (value: object) => JSON.stringify(value).replace(/[\x7f-\uffff]/g, (letter) => '\\u' + letter.charCodeAt(0).toString(16).padStart(4, '0'));

/** One visit to that step, with as many tries as it takes. */
export class WifiRun {
  private readonly begun: Begun;
  private running: Promise<unknown> = Promise.resolve();
  /** Somebody left, so nothing else is begun. */
  private left = false;
  private readonly isNew: boolean;
  constructor(
    private readonly api: ApiClient,
    private readonly port: Port,
    /** The one that gets another network. Without it a new one is made, the same for every try. */
    private hub: OwnHub | null,
    /** Where a new one goes. */
    private readonly spaceId?: string,
  ) {
    this.begun = new Begun(api);
    this.isNew = hub === null;
  }

  /** Answers once the hub is connected to the server, or null when somebody left. */
  join(name: HubInfo['name'], network: Network): Promise<OwnHub | null> {
    const mine = this.doJoin(name, network);
    this.running = mine.catch(() => {});
    return mine;
  }
  private async doJoin(name: HubInfo['name'], network: Network) {
    const hub = await this.port.hold(() => this.tell(name, network));
    return hub && (await this.isOnline(hub)) ? hub : null;
  }
  private async tell(name: HubInfo['name'], { ssid, password }: Network) {
    // First, because from when the server gives another secret until the hub has it, the hub has no server.
    const { hostname, ...kept } = await keptBy(this.port);
    const hub = (this.hub ??= await this.name(name));
    if (this.isNew) await this.begun.open();
    if (this.left) return null;
    if (this.isNew) this.begun.write({ hubs: [{ space: hub.spaceId, id: hub.id, at: Date.now() }] });
    const { secret } = await this.api.makeHub(hub.spaceId, hub.id, hub.label);
    // One that was there needs the new secret, whoever is still looking.
    if (this.left && this.isNew) return null;
    const settings = { ...kept, wifi: { hostname, credentials: [{ id: 1, ssid, password }] }, backend: { domain: location.host, authToken: secret } };
    if (!(await this.port.talk.set(ascii(settings)))) throw new Explained(t('El hub no ha guardado la red.', 'The hub did not save the network.'));
    this.begun.write({ hubs: [] });
    return hub;
  }
  private async name(name: HubInfo['name']): Promise<OwnHub> {
    const spaceId = this.spaceId ?? (await ownSpace(this.api));
    const taken = (await this.api.connections(spaceId)).filter((one) => one.hub).map(({ label }) => label);
    return { spaceId, id: crypto.randomUUID(), label: freeName(taken, name) };
  }

  /** False when somebody left. When the hub does not come it fails, and says why. */
  private async isOnline({ spaceId, id }: OwnHub) {
    const until = performance.now() + ONLINE_MS;
    while (!this.left) {
      let failed: unknown = null;
      const view = await this.api.hubView(spaceId, id).catch((e) => void (failed = e));
      if (view?.online) return true;
      // It was removed meanwhile, or this person is not signed in any more.
      const isOver = failed instanceof ApiError && [401, 403, 404].includes(failed.status);
      if (failed && (isOver || performance.now() >= until)) throw failed;
      if (performance.now() >= until) throw new Explained(await this.whyNot());
      await new Promise((next) => setTimeout(next, LOOK_MS));
    }
    return false;
  }
  private async whyNot() {
    const joined = await this.port.talk.says('WiFiInfo|Connected');
    if (joined === null) return NO_ANSWER;
    return joined === 'true'
      ? t('El hub tiene Wi-Fi, pero no llega al servidor.', 'The hub has Wi-Fi, but it does not reach the server.')
      : t('El hub no entra en la red. Comprueba el nombre y la contraseña.', 'The hub cannot join the network. Check its name and password.');
  }

  /** Somebody left. What is on its way to the hub gets there first, and a hub that never got its settings goes. */
  async undo() {
    this.left = true;
    await this.running;
    return this.begun.end();
  }
}
