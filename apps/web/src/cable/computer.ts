// This computer as the relay of the hub that is plugged into it, from the page in the browser. One for the page, so that it
// goes on from screen to screen, and in a tab that nobody looks at. One tab has the port, and the others wait for it.
import type { Radio } from '@concurrent/core';
import { ApiError, type ApiClient } from '../api/client';
import { t } from '../ui/language';
import type { Hub, HubInfo } from './hub';
import { between, KEYS_KEY, keyStore, type CableKey, type Saved } from './keys';
import { inPieces } from './pieces';
import { Relay } from './relay';
import { CableServer } from './server';

// The part of Web Serial used here. TypeScript does not ship its types.
interface HubPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number; bufferSize: number }): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}
type Filter = { usbVendorId: number; usbProductId: number };
export interface Ports {
  /** The ones that this browser may use without asking. */
  getPorts(): Promise<HubPort[]>;
  requestPort(options: { filters: Filter[] }): Promise<HubPort>;
  addEventListener(type: 'connect' | 'disconnect', what: (event: { target: unknown }) => void): void;
}
/** A phone has the app for this, and a browser there does not go on out of sight. */
const ports = () => (/Android/.test(navigator.userAgent) || window.concurrentHub ? undefined : (navigator as Navigator & { serial?: Ports }).serial);
export const canPlug = () => ports() !== undefined && 'locks' in navigator;

/** The chip of the Next and the one of the Lite. */
const CHIPS: Filter[] = [
  { usbVendorId: 0x1a86, usbProductId: 0x7523 },
  { usbVendorId: 0x1a86, usbProductId: 0x55d4 },
];
const LOCK = 'concurrent-usb';
const ASK_MS = 2000;
/** What says nothing for this long is no hub, and one that was unplugged is waited for without looking. */
const LOOK_MS = 30_000;
/** With no pulse for this long, nobody is in the middle of something. */
const REST_MS = 60_000;

/** Where the hub of this computer is. */
export type At =
  /** Another tab has the port. */
  | 'elsewhere'
  | 'out'
  /** The port is open, and nothing that is a hub answered yet. */
  | 'looking'
  /** The hub is there, and none of its shockers is a device here. */
  | 'unpaired'
  /** Its radio is not on yet. */
  | 'starting'
  /** The server is out of reach. */
  | 'offline'
  | 'on';

export class Computer {
  /** What the port could not do, in words. */
  problem: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly relay: Relay;
  private api: ApiClient | null = null;
  private userId = '';
  private saved: Saved = { keys: [], off: [], no: [] };
  private port: HubPort | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private write: ((line: string) => void) | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  /** The port is opened and closed in turns. */
  private turn: Promise<unknown> = Promise.resolve();
  /** What is plugged in has answered as a hub. Its chip is also in many other things. */
  private isHub = false;
  private lookUntil = 0;
  private looking: ReturnType<typeof setTimeout> | undefined;
  /** Gives the port to another tab. Null while another one has it, or nobody. */
  private letGo: (() => void) | null = null;
  private elsewhere = false;
  private waiting: AbortController | null = null;

  constructor(
    private readonly ports: () => Ports | undefined,
    private readonly server: CableServer,
  ) {
    this.relay = new Relay(
      (line) => this.write?.(line),
      server,
      () => this.changed(),
      (key) => this.ended(key),
      (key, radio) => this.called(key.id, radio),
    );
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private tell() {
    for (const fn of this.listeners) fn();
  }

  get keys(): readonly CableKey[] {
    return this.saved.keys;
  }
  get hub(): HubInfo | null {
    return this.relay.hub.info;
  }
  /** For what it is asked and told besides orders. */
  get talk(): Pick<Hub, 'says' | 'set'> {
    return this.relay.hub;
  }
  /** One at a time. Whoever leaves the set-up in the middle of it closes the port only once it is over. */
  async hold<T>(work: () => Promise<T>): Promise<T> {
    this.held++;
    const mine = this.last.then(work);
    this.last = mine.catch(() => {});
    try {
      return await mine;
    } finally {
      this.held--;
      if (!this.settingUp) this.leave();
    }
  }
  get at(): At {
    if (this.elsewhere) return 'elsewhere';
    if (!this.port) return 'out';
    if (!this.hub) return 'looking';
    if (!this.relay.these.length) return 'unpaired';
    if (!this.relay.hub.ready) return 'starting';
    return this.relay.connected ? 'on' : 'offline';
  }

  /** The same for the device of one key. `unpaired` is a hub that does not have its shocker. */
  atOf(key: CableKey): At {
    const { at } = this;
    if (at === 'elsewhere' || at === 'out' || at === 'looking') return at;
    if (!this.relay.hub.has(key)) return 'unpaired';
    if (!this.relay.hub.ready) return 'starting';
    return this.relay.isOpen(key) ? 'on' : 'offline';
  }

  /** The owner is here. What was set up in this browser goes on by itself. */
  start(api: ApiClient, userId: string) {
    const ports = this.ports();
    if (!ports || this.api) return;
    this.api = api;
    this.server.signIn(api);
    this.userId = userId;
    ports.addEventListener('connect', () => this.look());
    ports.addEventListener('disconnect', ({ target }) => target === this.port && this.unplug());
    // Whatever the page was doing, the device stops before it is gone.
    addEventListener('pagehide', () => this.unplug());
    addEventListener('pageshow', ({ persisted }) => persisted && this.look());
    addEventListener('online', () => (this.relay.online(), this.renew(), void this.giveBack()));
    // Another tab set it up or turned it off.
    addEventListener('storage', ({ key }) => key === KEYS_KEY && this.read());
    this.read();
    void this.giveBack();
  }
  private read() {
    this.saved = keyStore.read(this.userId);
    this.use();
  }
  private keep(keys: CableKey[], off = this.saved.off, no = this.saved.no) {
    this.saved = { keys, off, no: [...new Set(no)] };
    keyStore.write(this.userId, this.saved);
    this.use();
  }
  private use() {
    this.relay.use(this.saved.keys);
    if (this.saved.keys.length) this.resume();
    else if (!this.settingUp && !this.held) this.end();
    this.tell();
  }

  /**
   * Whether this page can be loaded again, which unplugs the hub for a moment. Not while others are sending, and only with somebody
   * in front: if the page did not come back, because they have to sign in again, nobody would know that the hub is out.
   */
  canRest() {
    return !this.port || (!document.hidden && !this.held && performance.now() - this.relay.hub.pulsedAt > REST_MS);
  }

  // Which tab has the port

  /** False when another tab has it. With `signal` it waits for that tab to close instead. */
  private async take(signal?: AbortSignal) {
    // This one may be about to let go of it.
    await this.turn;
    if (this.letGo) return true;
    return new Promise<boolean>((resolve, reject) => {
      const held = (lock: unknown) => {
        if (lock && !signal?.aborted) return new Promise<void>((done) => ((this.letGo = done), (this.elsewhere = false), resolve(true)));
        resolve(false);
      };
      navigator.locks.request(LOCK, signal ? { signal } : { ifAvailable: true }, held).catch(reject);
    });
  }
  /** Takes the port now, or as soon as the tab that has it is closed. */
  private resume() {
    if (this.letGo) return this.look();
    if (this.waiting) return;
    const waiting = (this.waiting = new AbortController());
    void (async () => {
      if (!(await this.take())) {
        if (waiting.signal.aborted) return;
        this.elsewhere = true;
        this.tell();
        // Aborted, when there is nothing to relay any more.
        if (!(await this.take(waiting.signal).catch(() => false))) return;
      }
      if (this.waiting === waiting) this.waiting = null;
      if (waiting.signal.aborted) return this.end();
      this.renew();
      this.look();
      this.tell();
    })();
  }
  /** Nothing to relay any more. */
  private end() {
    this.waiting?.abort();
    this.waiting = null;
    this.elsewhere = false;
    this.unplug();
    const { letGo } = this;
    this.letGo = null;
    // The next tab finds it closed.
    void this.turn.then(letGo);
    this.tell();
  }

  // The port

  /** While somebody chooses what each shocker is, the port stays open without any key. */
  private settingUp = false;
  private held = 0;
  private last: Promise<unknown> = Promise.resolve();
  get isSettingUp() {
    return this.settingUp;
  }
  setUp() {
    this.settingUp = true;
  }
  /**
   * Takes the only hub that this browser may use already. Without one, or for `another`, the person picks the port, which only
   * works from a tap. False when they picked none.
   */
  async choose(another = false): Promise<boolean> {
    this.problem = null;
    if (!(await this.take())) {
      this.elsewhere = true;
      this.tell();
      return false;
    }
    if (!this.saved.keys.length) this.setUp();
    let port: HubPort;
    try {
      const [known, ...more] = another ? [] : await this.allowed();
      port = known && !more.length ? known : await this.ports()!.requestPort({ filters: CHIPS });
    } catch {
      // Closed without picking one.
      this.leave();
      return false;
    }
    if (this.port !== port) this.unplug();
    this.lookUntil = performance.now() + LOOK_MS;
    await this.open(port);
    if (!this.port) {
      this.problem = t('No se puede abrir el puerto.', 'The port cannot be opened.');
      this.leave();
      return false;
    }
    this.tick();
    return true;
  }
  /** The set-up is over, one way or the other. */
  leave() {
    this.settingUp = false;
    if (!this.saved.keys.length && !this.held) this.end();
    else this.tell();
  }

  /** Something may be plugged in now. */
  private look() {
    this.lookUntil = performance.now() + LOOK_MS;
    this.tick();
  }
  /** Opens the port when it is there, and asks until the hub is ready. What does not answer is no hub, and is left alone. */
  private tick() {
    clearTimeout(this.looking);
    if (!this.letGo || this.relay.hub.ready) return;
    const over = performance.now() >= this.lookUntil && !this.isHub;
    if (over && this.port) {
      this.problem = t('El hub no responde.', 'The hub is not answering.');
      this.unplug();
      this.tell();
    }
    if (over) return;
    if (this.port) this.relay.hub.ask();
    else void this.find();
    this.looking = setTimeout(() => this.tick(), ASK_MS);
  }
  /** The ones with the chip of a hub that are plugged in and need no permission. */
  private async allowed() {
    return (await this.ports()!.getPorts()).filter((port) => {
      const { usbVendorId, usbProductId } = port.getInfo();
      return CHIPS.some((chip) => chip.usbVendorId === usbVendorId && chip.usbProductId === usbProductId);
    });
  }
  private async find() {
    for (const port of await this.allowed()) if (!this.port && this.letGo) await this.open(port);
  }
  private open(port: HubPort) {
    const opened = this.turn.then(async () => {
      if (this.port || !this.letGo) return;
      try {
        await port.open({ baudRate: 115_200, bufferSize: 16_384 });
        // One after the other: the hub starts again when RTS is on and DTR is not.
        await port.setSignals({ requestToSend: false });
        await port.setSignals({ dataTerminalReady: false });
        const writer = (this.writer = port.writable!.getWriter());
        // When it fails the port is out, which is also how the reading ends.
        this.write = inPieces((bytes) => writer.write(bytes).catch(() => {}));
      } catch {
        // It went away meanwhile, or another program has it.
        await port.close().catch(() => {});
        return;
      }
      this.port = port;
      this.problem = null;
      void this.listen(port);
      this.relay.hub.ask();
      this.tell();
    });
    this.turn = opened;
    return opened;
  }
  private async listen(port: HubPort) {
    while (this.port === port && port.readable) {
      const reader = (this.reader = port.readable.getReader());
      try {
        for (let read = await reader.read(); !read.done && this.port === port; read = await reader.read()) this.relay.hub.heard(read.value);
      } catch {
        // Too much came at once, and the port has another stream. When it is out it has none.
      } finally {
        reader.releaseLock();
      }
    }
    if (this.port !== port) return;
    this.unplug();
    this.look();
  }
  /** What is on is stopped before anything else, in this same moment, because the page may not have another. */
  private unplug() {
    const { port, writer, reader } = this;
    clearTimeout(this.looking);
    this.relay.close();
    if (!port) return;
    this.port = this.writer = this.write = this.reader = null;
    this.isHub = false;
    this.turn = this.turn.then(async () => {
      // What was written goes out first. Closing the port throws away the rest.
      await writer?.close().catch(() => {});
      await reader?.cancel().catch(() => {});
      await port.close().catch(() => {});
    });
    this.relay.hub.lost();
    this.tell();
  }

  private changed() {
    if (this.port && this.hub) this.isHub = true;
    // It stopped answering, or started again.
    if (this.port && !this.relay.hub.ready) this.tick();
    this.tell();
  }

  // The keys

  /** The page that has the port gets another secret for each key, also without a hub, so that no other one goes on being good. */
  private renew() {
    if (!this.letGo) return;
    for (const key of this.saved.keys) if (!this.server.knows(key)) void this.server.takes(key).then((taken) => taken || this.ended(key));
  }
  /** The server does not have it any more. One that this page gave back itself is no news. */
  private ended({ id, device }: CableKey) {
    if (this.saved.keys.some((key) => key.id === id)) this.keep(this.saved.keys.filter((key) => key.id !== id), this.saved.off, [...this.saved.no, device]);
  }
  /** One more device that has its hub here. */
  pair(key: CableKey, secret: string) {
    this.server.learn(key.id, secret);
    this.keep([...this.saved.keys, key], this.saved.off, this.saved.no.filter((id) => id !== key.device));
  }
  /** Its shocker was paired again, here or anywhere else. */
  private called(id: string, { shocker, model }: Radio) {
    const key = this.saved.keys.find((one) => one.id === id);
    if (key && (key.shocker !== shocker || key.model !== model)) this.keep(this.saved.keys.map((one) => (one === key ? { ...key, shocker, model } : one)));
  }
  /** Whether somebody took the USB of this device away from here. */
  refused(device: string) {
    return this.saved.no.includes(device);
  }
  /** Another key takes their place, or somebody took them away: `refused`. The server is told, now or once there is a network. */
  async turnOff(keys: readonly CableKey[], refused = false) {
    if (!keys.length) return;
    this.keep(
      this.saved.keys.filter((key) => !keys.includes(key)),
      [...this.saved.off, ...keys.map(({ id, device }) => ({ id, device }))],
      refused ? [...this.saved.no, ...keys.map(({ device }) => device)] : this.saved.no,
    );
    await this.giveBack();
  }
  /**
   * Whoever was here signs out, and what they had on USB ends, now or the next time that they come. How each shocker is called stays,
   * because with OpenShock nobody else may know it, and it would have to be paired again.
   */
  signOut() {
    for (const { device, shocker, model } of this.saved.keys) between.write(device, { shocker, ...(model && { model }) });
    return this.turnOff(this.saved.keys);
  }
  private async giveBack() {
    await Promise.all(
      this.saved.off.map(async ({ id, device }) => {
        try {
          await this.api!.revokeKey(device, id);
        } catch (error) {
          // One that is not there, or whose device is not, was given back already.
          if (!(error instanceof ApiError && error.status === 404)) return;
        }
        this.keep(this.saved.keys, this.saved.off.filter((key) => key.id !== id));
      }),
    );
  }
}

/** What this browser is called where the keys are listed. */
export function browserName(agent = navigator.userAgent) {
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : 'Chrome';
  const system = /Windows/.test(agent) ? 'Windows' : /CrOS/.test(agent) ? 'ChromeOS' : /Mac OS/.test(agent) ? 'Mac' : 'Linux';
  return t(`${browser} en ${system}`, `${browser} on ${system}`);
}

export const computer = new Computer(ports, new CableServer());
