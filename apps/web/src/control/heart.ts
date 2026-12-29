// A sports band that shares its pulse over Bluetooth, and what the control does with it. Any band with the standard
// Heart Rate service works. The reading stays in this page.
import { z } from 'zod';
import { t } from '../ui/language';
import { storedJson } from '../ui/stored';
import { clamp } from './gesture';
import { player } from './touch';

export const RULES = ['beats', 'gradual', 'above', 'below'] as const;
export type Rule = (typeof RULES)[number];
/** The first two grow with the pulse, the others are all or nothing. */
export const grows = (rule: Rule) => rule === 'beats' || rule === 'gradual';
export const MIN_LIMIT = 50;
export const MAX_LIMIT = 190;
const RESTING_BPM = 60;

type Settings = { rule: Rule; limit: number; range: readonly [low: number, high: number]; bpm: number | null };

/** The level for the pulse of each moment. Without a reading it rests. */
export function heartPlayer(settings: () => Settings) {
  let now: Settings;
  const level = () => Math.round(now.range[0] + (now.range[1] - now.range[0]) * clamp((now.bpm! - RESTING_BPM) / Math.max(1, now.limit - RESTING_BPM)));
  // One turn of this rhythm lasts a second at normal speed, so its speed is the pulse.
  const beat = player(() => ({ rhythm: 'pulse', speed: ((now.bpm ?? 0) / 60) * 100, range: [level(), level()] }));
  return (ms: number) => {
    now = settings();
    const { rule, bpm, limit, range } = now;
    const beating = beat(ms);
    if (bpm === null) return 0;
    if (rule === 'beats') return beating;
    if (rule === 'gradual') return level();
    return (rule === 'above' ? bpm > limit : bpm < limit) ? range[1] : 0;
  };
}

/** Reads a Heart Rate Measurement. Null while the band is not touching the skin or has no reading. */
export function readBpm(data: DataView): number | null {
  if (data.byteLength < 2) return null;
  const flags = data.getUint8(0);
  const wide = (flags & 1) === 1;
  if (wide && data.byteLength < 3) return null;
  // Bit 2 says that the band knows about contact, bit 1 that there is some.
  if ((flags & 0b110) === 0b100) return null;
  return (wide ? data.getUint16(1, true) : data.getUint8(1)) || null;
}

// The part of Web Bluetooth used here. TypeScript does not ship its types.
interface Measurement extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<unknown>;
}
interface BandDevice extends EventTarget {
  id: string;
  name?: string;
  gatt: {
    connect(): Promise<{ getPrimaryService(name: string): Promise<{ getCharacteristic(name: string): Promise<Measurement> }> }>;
    disconnect(): void;
  };
  /** Newer browsers. `advertisementreceived` says that it is near, which one that was allowed on another visit may need first. */
  watchAdvertisements?(options: { signal: AbortSignal }): Promise<void>;
  forget?(): Promise<void>;
}
type Bluetooth = {
  requestDevice(options: { filters: Array<{ services: string[] }> }): Promise<BandDevice>;
  /** The ones that this browser may use without asking. Few browsers keep them from one visit to the next. */
  getDevices?(): Promise<BandDevice[]>;
};
const bluetooth = () => (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth;
/** Chrome and Edge, on Android and on computers. Not Safari nor Firefox, and not the offline panel. */
export const canUseBand = () => bluetooth() !== undefined && !window.concurrentHub;

const SILENT_MS = 5000;
const NEAR_MS = 10_000;
const RETRY_MS = [500, 2000, 5000, 10_000];

const KnownSchema = z.object({
  /** Ours, for its address. */
  key: z.string(),
  /** The one of the browser, which is another one on each visit where it does not keep the permission. */
  id: z.string(),
  name: z.string(),
});
/** A band that was added in this browser. */
export type Known = z.infer<typeof KnownSchema>;
const bands = storedJson('concurrent-bands', z.array(KnownSchema), []);

/** `key` is the band that it is about, when it is one that was added. */
export type BandState = { link: 'off' | 'connecting' | 'on'; key: string | null; name: string; bpm: number | null; problem: string | null };

export class Band {
  state: BandState = { link: 'off', key: null, name: '', bpm: null, problem: null };
  /** The last one used goes first. */
  known: readonly Known[] = bands.read();
  private readonly listeners = new Set<() => void>();
  /** The one in use. What another one still says or does counts for nothing. */
  private device: BandDevice | null = null;
  /** Those that this page got from the browser, which can be used again without asking. */
  private readonly allowed = new Map<string, BandDevice>();
  private readonly listened = new WeakSet<BandDevice>();
  /** Grows with each try to connect, so that an older one that is still waiting gives up. */
  private turn = 0;
  /** Those that did not answer the last time. */
  private readonly silent = new Set<string>();
  private silence: ReturnType<typeof setTimeout> | undefined;

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private set(change: Partial<BandState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }
  private keep(known: Known[]) {
    this.known = known;
    bands.write(known);
  }

  /** The one that was used last, or one that the person picks when the browser does not let this page use it. Must be called from a tap. */
  choose() {
    // One that did not answer may be at home, so the next tap lets them pick another.
    return this.link(() => this.find(this.known.filter(({ id }) => !this.silent.has(id))));
  }
  /** That one. Must be called from a tap, because the browser may ask for it again. */
  connect(key: string) {
    return this.link(() => this.find(this.known.filter((one) => one.key === key)));
  }
  /** Lets the person pick a band, and remembers it once it says a pulse. Must be called from a tap. False when there is none. */
  async add(): Promise<boolean> {
    await this.link(async () => undefined);
    return this.state.link === 'on';
  }
  /** On a new visit, where the browser still lets this page use it. Nobody asked, so nothing is said until it is there, and a tap goes first. */
  async resume() {
    if (this.state.link !== 'off' || !this.known.length || !bluetooth()?.getDevices) return;
    const device = await this.find(this.known);
    if (!device || this.state.link !== 'off') return;
    this.use(device);
    await this.open(device, [0], true);
  }
  /** Not from here any more. */
  async forget(key: string) {
    const one = this.known.find((known) => known.key === key);
    if (!one) return;
    this.keep(this.known.filter((known) => known !== one));
    const device = this.allowed.get(one.id);
    this.allowed.delete(one.id);
    if (this.state.key === key) this.leave();
    this.set({});
    await device?.forget?.().catch(console.error);
  }
  private leave() {
    const { device } = this;
    this.device = null;
    this.turn++;
    clearTimeout(this.silence);
    this.set({ link: 'off', key: null, name: '', bpm: null });
    device?.gatt.disconnect();
  }
  /** What was added before, for this one. One with the same name that this visit knows nothing of is the same, with another id. */
  private entryOf({ id, name }: BandDevice) {
    return this.known.find((one) => one.id === id) ?? this.known.find((one) => one.name === name && !this.allowed.has(one.id));
  }

  private async find(these: readonly Known[]) {
    if (these.some(({ id }) => !this.allowed.has(id))) for (const one of (await bluetooth()!.getDevices?.().catch(() => [])) ?? []) this.allowed.has(one.id) || this.allowed.set(one.id, one);
    return these.map(({ id }) => this.allowed.get(id)).find((one) => one !== undefined);
  }

  private async link(find: () => Promise<BandDevice | undefined>) {
    if (this.state.link === 'connecting') return;
    if (this.state.link === 'on') this.leave();
    this.set({ link: 'connecting', key: null, name: '', problem: null });
    let device: BandDevice;
    try {
      device = (await find()) ?? (await bluetooth()!.requestDevice({ filters: [{ services: ['heart_rate'] }] }));
    } catch (error) {
      const closed = error instanceof DOMException && error.name === 'NotFoundError';
      return this.set({ link: 'off', problem: closed ? null : t('El Bluetooth está apagado o sin permiso.', 'Bluetooth is off or not allowed.') });
    }
    this.use(device);
    await this.open(device, [0]);
    if (this.state.link === 'on') this.silent.delete(device.id);
    else if (this.device === device) this.silent.add(device.id);
  }
  private use(device: BandDevice) {
    if (!this.listened.has(device)) {
      this.listened.add(device);
      device.addEventListener('gattserverdisconnected', () => {
        if (this.device === device && this.state.link === 'on') void this.open(device, RETRY_MS);
      });
    }
    this.allowed.set(device.id, device);
    this.device = device;
    this.set({ key: this.entryOf(device)?.key ?? null, name: device.name ?? t('la pulsera', 'the band') });
  }

  /** Waits until it is heard, where the browser can tell. */
  private async near(device: BandDevice) {
    if (!device.watchAdvertisements) return;
    const over = new AbortController();
    const timer = setTimeout(() => over.abort(), NEAR_MS);
    const heard = new Promise<void>((resolve) => {
      over.signal.addEventListener('abort', () => resolve());
      device.addEventListener('advertisementreceived', () => resolve(), { once: true, signal: over.signal });
    });
    await Promise.race([heard, device.watchAdvertisements({ signal: over.signal }).then(() => heard, () => {})]);
    clearTimeout(timer);
    over.abort();
  }

  /** Tries once after each delay. The last time it waits until the band is near. */
  private async open(device: BandDevice, delays: readonly number[], quiet = false) {
    const turn = ++this.turn;
    clearTimeout(this.silence);
    if (!quiet) this.set({ link: 'connecting', bpm: null });
    const read = async () => {
      const service = await (await device.gatt.connect()).getPrimaryService('heart_rate');
      const measurement = await service.getCharacteristic('heart_rate_measurement');
      measurement.addEventListener('characteristicvaluechanged', () => this.device === device && measurement.value && this.read(readBpm(measurement.value)));
      await measurement.startNotifications();
    };
    const tries = [...delays.map((ms) => () => (ms ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : undefined)), () => this.near(device)];
    for (const wait of device.watchAdvertisements ? tries : tries.slice(0, -1)) {
      await wait();
      if (this.turn !== turn) return;
      try {
        await read();
        if (this.turn !== turn) {
          // The newer try may be with this same band.
          if (this.device !== device) device.gatt.disconnect();
          return;
        }
        const before = this.entryOf(device);
        const now: Known = { key: before?.key ?? crypto.randomUUID(), id: device.id, name: device.name ?? before?.name ?? t('Pulsera', 'Band') };
        this.keep([now, ...this.known.filter((one) => one !== before)]);
        this.set({ link: 'on', key: now.key });
        return;
      } catch {
        if (this.turn !== turn) return;
        device.gatt.disconnect();
      }
    }
    if (!quiet) this.set({ link: 'off', bpm: null, problem: t(`No se puede leer el pulso de ${this.state.name}.`, `Can't read the pulse from ${this.state.name}.`) });
  }

  private read(bpm: number | null) {
    clearTimeout(this.silence);
    if (bpm !== null) this.silence = setTimeout(() => this.set({ bpm: null }), SILENT_MS);
    if (bpm !== this.state.bpm) this.set({ bpm });
  }
}
/** One for the page, so that it stays linked from screen to screen. */
export const band = new Band();
