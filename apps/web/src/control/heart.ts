// A sports band that shares its pulse over Bluetooth, and what the control does with it. Any band with the standard
// Heart Rate service works. The reading stays in this page.
import { t } from '../ui/language';
import { clamp } from './gesture';
import { player } from './touch';

export const RULES = ['late', 'sube', 'pasa', 'baja'] as const;
export type Rule = (typeof RULES)[number];
/** The first two grow with the pulse, the others are all or nothing. */
export const grows = (rule: Rule) => rule === 'late' || rule === 'sube';
export const MIN_LIMIT = 50;
export const MAX_LIMIT = 190;
const RESTING_BPM = 60;

type Settings = { rule: Rule; limit: number; range: readonly [low: number, high: number]; bpm: number | null };

/** The level for the pulse of each moment. Without a reading it rests. */
export function heartPlayer(settings: () => Settings) {
  let now: Settings;
  const level = () => Math.round(now.range[0] + (now.range[1] - now.range[0]) * clamp((now.bpm! - RESTING_BPM) / Math.max(1, now.limit - RESTING_BPM)));
  // One turn of this rhythm lasts a second at normal speed, so its speed is the pulse.
  const beat = player(() => ({ rhythm: 'pulso', speed: ((now.bpm ?? 0) / 60) * 100, range: [level(), level()] }));
  return (ms: number) => {
    now = settings();
    const { rule, bpm, limit, range } = now;
    const beating = beat(ms);
    if (bpm === null) return 0;
    if (rule === 'late') return beating;
    if (rule === 'sube') return level();
    return (rule === 'pasa' ? bpm > limit : bpm < limit) ? range[1] : 0;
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
  name?: string;
  gatt: {
    connect(): Promise<{ getPrimaryService(name: string): Promise<{ getCharacteristic(name: string): Promise<Measurement> }> }>;
    disconnect(): void;
  };
}
type Bluetooth = { requestDevice(options: { filters: Array<{ services: string[] }> }): Promise<BandDevice> };
const bluetooth = () => (navigator as Navigator & { bluetooth?: Bluetooth }).bluetooth;
/** Chrome and Edge, on Android and on computers. Not Safari nor Firefox, and not the offline panel. */
export const canUseBand = () => bluetooth() !== undefined && !window.concurrentHub;

const SILENT_MS = 5000;
const RETRY_MS = [500, 2000, 5000, 10_000];

export type BandState = { link: 'off' | 'connecting' | 'on'; name: string; bpm: number | null; problem: string | null };

export class Band {
  state: BandState = { link: 'off', name: '', bpm: null, problem: null };
  private readonly listeners = new Set<() => void>();
  private device: BandDevice | null = null;
  private silence: ReturnType<typeof setTimeout> | undefined;

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private set(change: Partial<BandState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  /** Lets the person pick a band. Must be called from a tap. */
  async choose() {
    if (this.state.link !== 'off') return;
    this.set({ link: 'connecting', problem: null });
    let device: BandDevice;
    try {
      device = await bluetooth()!.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    } catch (error) {
      const closed = error instanceof DOMException && error.name === 'NotFoundError';
      return this.set({ link: 'off', problem: closed ? null : t('El Bluetooth está apagado o sin permiso.', 'Bluetooth is off or not allowed.') });
    }
    if (device !== this.device) {
      this.device = device;
      device.addEventListener('gattserverdisconnected', () => {
        if (this.device === device && this.state.link === 'on') void this.link(device, RETRY_MS);
      });
    }
    this.set({ name: device.name ?? t('la pulsera', 'the band') });
    await this.link(device, [0]);
  }

  /** Tries once after each delay. */
  private async link(device: BandDevice, delays: readonly number[]) {
    clearTimeout(this.silence);
    this.set({ link: 'connecting', bpm: null });
    for (const ms of delays) {
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      try {
        const service = await (await device.gatt.connect()).getPrimaryService('heart_rate');
        const measurement = await service.getCharacteristic('heart_rate_measurement');
        measurement.addEventListener('characteristicvaluechanged', () => measurement.value && this.read(readBpm(measurement.value)));
        await measurement.startNotifications();
        this.set({ link: 'on' });
        return;
      } catch {
        device.gatt.disconnect();
      }
    }
    this.set({ link: 'off', bpm: null, problem: t(`No se puede leer el pulso de ${this.state.name}.`, `Can't read the pulse from ${this.state.name}.`) });
  }

  private read(bpm: number | null) {
    clearTimeout(this.silence);
    if (bpm !== null) this.silence = setTimeout(() => this.set({ bpm: null }), SILENT_MS);
    if (bpm !== this.state.bpm) this.set({ bpm });
  }
}
/** One for the page, so that it stays linked from screen to screen. */
export const band = new Band();
