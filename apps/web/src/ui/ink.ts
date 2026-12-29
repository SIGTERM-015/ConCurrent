// The pressed fingerprint, generated once into an offscreen canvas, plus the paper grain.
import { clamp } from '../control/gesture';
import { color, onTheme, vision } from './theme';

export const PRINT_W = 510;
export const PRINT_H = 620;
/** The ink that the print is made with. It varies a little over the print, and this is its middle. */
export const MADE_WITH = '#50233e';

const smooth = (t: number) => t * t * (3 - 2 * t);
function hash(x: number, y: number) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, y: number) {
  const a = Math.floor(x), b = Math.floor(y), u = smooth(x - a), v = smooth(y - b);
  return (hash(a, b) * (1 - u) + hash(a + 1, b) * u) * (1 - v) + (hash(a, b + 1) * (1 - u) + hash(a + 1, b + 1) * u) * v;
}

/** One way to press the finger: how thick the ridges are, how much ink they carry, where more than 1 leaves no paper through, and how much there is in the valleys. */
type Press = { thick: number; ridge: number; valley: number };
/** Of the wet ones there is one for each step of strength. More ink is thicker and denser ridges, and valleys that fill. */
const STEPS = 5;
const PRESSES: Press[] = [
  { thick: 0, ridge: 1, valley: 0 },
  { thick: 0.4, ridge: 1, valley: 0 },
  ...Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS).map((s) => ({ thick: 0.05 + 0.75 * s, ridge: 0.45 + 0.8 * s, valley: 0.05 + 0.5 * s ** 1.6 })),
];
const DRY = 0, PLAIN = 1, WET = 2;
let masters: HTMLCanvasElement[] | null = null;
let url = '', tornUrl = '';

/** The print at full resolution. */
export const printCanvas = () => prints()[PLAIN]!;

/** One for each way to press. Built on first use and cached. */
function prints(): HTMLCanvasElement[] {
  if (masters) return masters;
  const all = PRESSES.map(() => new ImageData(PRINT_W, PRINT_H));
  for (let j = 0; j < PRINT_H; j++) {
    for (let i = 0; i < PRINT_W; i++) {
      const u = (i - PRINT_W * 0.51) / (PRINT_W * 0.389), v = (j - PRINT_H * 0.49) / (PRINT_H * 0.435);
      const x = u * 0.985 + v * 0.235, y = v * 0.985 - u * 0.16;
      const outline = Math.hypot(x * (1 + 0.07 * y), y) + 0.02 * Math.sin(4 * x - 4 * y);
      if (outline > 1.06) continue;
      // A tilted loop rises over a lower field of arches. Where they meet forms the delta.
      const bend = x - 0.1 + 0.2 * Math.sin(3 * y + 0.6) + 0.06 * Math.sin(5 * x - 2 * y);
      const yy = y + 0.17 + 0.055 * Math.sin(x * 5);
      const loop = Math.hypot(bend * 0.94, yy * 0.7) + 0.12 * yy;
      const arches = 1.38 - 0.63 * y + 0.13 * x + 0.16 * Math.cos(3 * x + 0.7 * y);
      const d = loop - arches, field = Math.min(loop, arches) - 0.06 * Math.exp(-Math.abs(d) / 0.065);
      const broad = noise(i * 0.016, j * 0.016), fine = noise(i * 0.08, j * 0.08), speck = hash(i, j);
      const swirl = Math.atan2(yy * 0.7, bend * 0.94);
      const phase = field * 143 + swirl + 1.6 * broad + 0.55 * fine + 0.7 * Math.sin(13 * y + 7 * x);
      const crest = Math.sin(phase), edge = clamp((1.008 - outline + (broad - 0.5) * 0.11) * 14);
      const crease1 = Math.abs(y - 0.27 - 0.34 * x - 0.09 * Math.sin(x * 4));
      const crease2 = Math.abs(y + 0.56 + 0.35 * x + 0.05 * Math.sin(x * 7));
      const cracks = 1 - 0.7 * Math.exp(-((crease1 / 0.017) ** 2)) * (0.5 + broad * 0.5) - 0.45 * Math.exp(-((crease2 / 0.011) ** 2));
      const pore = clamp((fine - 0.14) * 4.4 + 0.21);
      const ridge = crest + (broad - 0.5) * 0.7 + (speck - 0.5) * 0.38;
      const pad = edge * clamp((1.15 - outline) * 2.9, 0.26, 1), kept = cracks * pore * (0.65 + 0.35 * speck);
      const id = 4 * (i + j * PRINT_W);
      all.forEach(({ data }, n) => {
        const { thick, ridge: full, valley } = PRESSES[n]!;
        data[id] = 68 + 23 * broad;
        data[id + 1] = 24 + 22 * broad;
        data[id + 2] = 52 + 20 * broad;
        data[id + 3] = 255 * pad * (valley + (1 - valley) * clamp(full * kept * clamp((ridge - 0.3 + 1.5 * thick) * 2.1)));
      });
    }
  }
  return (masters = all.map((px) => {
    const print = canvas();
    print.getContext('2d')!.putImageData(px, 0, 0);
    return print;
  }));
}

/** The print as an image URL, for small static uses (people rows). */
export function printURL(): string {
  return (url ||= printCanvas().toDataURL());
}
/** The one of Shock for who sees no colour. */
export function tornURL(): string {
  return (tornUrl ||= tint('#000000', true)[PLAIN]!.toDataURL());
}

/** How far a tear pulls each band of the print to a side, from -1 to 1. Some bands stay. */
const BAND = 22;
const tear = (y: number) => {
  const pull = hash(Math.floor(y / BAND), 7) * 2 - 1;
  return Math.abs(pull) < 0.25 ? 0 : pull;
};
/** How far, in print pixels, for who can only tell Shock by its shape. */
const TORN = 24;

/** The same print in another ink, for every way to press. */
function tint(color: string, torn = false): HTMLCanvasElement[] {
  if (color === MADE_WITH) return prints();
  return prints().map((print) => {
    const tinted = canvas();
    const ctx = tinted.getContext('2d')!;
    for (let y = 0; y < PRINT_H; y += BAND) ctx.drawImage(print, 0, y, PRINT_W, BAND, torn ? TORN * tear(y) : 0, y, PRINT_W, BAND);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, PRINT_W, PRINT_H);
    return tinted;
  });
}

/** The everyday ink, and the one that is only of Shock, from styles.css. Kept until the colours change, since every frame needs them. */
let inks: { plain: HTMLCanvasElement[]; shock: HTMLCanvasElement[] } | null = null;
onTheme(() => void (inks = null));

type Ink = {
  /** Where the ink starts, as a fraction of the print. */
  x: number;
  y: number;
  /** How strong it is now: 0 is dry, 1 floods the whole print. */
  level: number;
  /** 0 at rest, 1 under a finger. */
  press: number;
  /** Rings running out from the finger, each by its age from 0 to 1. */
  ripples: readonly number[];
  /** What is felt, which is a vibration before a shock. */
  mode: 'vibrate' | 'sound' | 'shock' | null;
  /** With Shock chosen: how much of the print shows the vibration before a shock, the level that comes and how near it is, all from 0 to 1. */
  before?: { shown: number; level: number; near: number };
  /** Milliseconds, or null for a print that does not move. The tear of Shock is there anyway. */
  time: number | null;
};

/** How much of its ink the dry print shows. It gives way to the wet one under a finger. */
export const dryness = (press: number) => 0.55 - 0.25 * press;

const canvas = () => Object.assign(document.createElement('canvas'), { width: PRINT_W, height: PRINT_H });
let layer: HTMLCanvasElement | null = null;
const STRIP = 3;

/** The last strength that was mixed. The level rests far more than it moves. */
let mix: { canvas: HTMLCanvasElement; of: HTMLCanvasElement[] | null; step: number } | null = null;
/** The print as wet as a strength from 0 to 1, between the two steps around it. */
function wetAs(prints: HTMLCanvasElement[], strength: number): HTMLCanvasElement {
  const step = Math.min(STEPS * strength, STEPS - 0.001), low = Math.floor(step);
  mix ??= { canvas: canvas(), of: null, step: 0 };
  if (mix.of === prints && mix.step === step) return mix.canvas;
  Object.assign(mix, { of: prints, step });
  const ctx = mix.canvas.getContext('2d')!;
  ctx.clearRect(0, 0, PRINT_W, PRINT_H);
  // They add up. One over the other would be more ink than either.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1 - step + low;
  ctx.drawImage(prints[WET + low]!, 0, 0);
  ctx.globalAlpha = step - low;
  ctx.drawImage(prints[WET + low + 1]!, 0, 0);
  return mix.canvas;
}

/**
 * The print as a gauge. At rest it is dry: hairlines, the same at any level. What is sent is wet ink, and its level is how far
 * it has spread from the finger, how thick and dense the ridges are, how full the valleys and how much it all trembles. The colour
 * says only the mode: red is Shock, which also tears the print. The vibration before a shock is in the everyday ink, and then the red one grows from the finger to where the shock will be.
 */
export function drawInk(ctx: CanvasRenderingContext2D, ink: Ink) {
  layer ??= canvas();
  const wet = layer.getContext('2d')!;
  const { level, press, time, mode } = ink;
  const { shown, level: next, near } = ink.before ?? { shown: mode === 'shock' ? 0 : 1, level: 0, near: 0 };
  const cx = ink.x * PRINT_W, cy = ink.y * PRINT_H;
  const { plain, shock } = (inks ??= { plain: tint(color('print')), shock: tint(color('print-hot'), vision() === 'achroma') });
  /** From the finger to the end of the print that is further away, which only the highest levels reach. */
  const most = 1.25 * Math.max(cy, PRINT_H - cy);

  /** Presses the ridges onto the layer as strong as a level is, as far as the ink has spread. */
  const soak = (prints: HTMLCanvasElement[], strength: number, spread = 1) => {
    const print = wetAs(prints, strength);
    wet.globalCompositeOperation = 'source-over';
    wet.clearRect(0, 0, PRINT_W, PRINT_H);
    for (let y = 0; y < PRINT_H; y += STRIP) {
      const far = (y - cy) / PRINT_H;
      let swell = (0.03 + 0.12 * level) * press * Math.exp(-(far ** 2) / 0.05);
      for (const age of ink.ripples) swell += 0.07 * (1 - age) * Math.exp(-((Math.abs(far) - age) ** 2) / 0.002);
      const w = PRINT_W * (1 + swell);
      const x = (PRINT_W - w) * ink.x + press * (time !== null ? tremble(mode, y, time) * level : mode === 'shock' && vision() !== 'achroma' ? tear(y) * (10 + 24 * level) : 0);
      wet.drawImage(print, 0, y, PRINT_W, STRIP, x, y, w, STRIP);
    }
    wet.globalCompositeOperation = 'destination-in';
    const edge = wet.createRadialGradient(cx, cy, 0, cx, cy, most * (0.13 + 0.87 * strength) * spread);
    edge.addColorStop(0, '#000');
    edge.addColorStop(0.8, '#000');
    edge.addColorStop(1, '#0000');
    wet.fillStyle = edge;
    wet.fillRect(0, 0, PRINT_W, PRINT_H);
  };

  ctx.clearRect(0, 0, PRINT_W, PRINT_H);
  for (const [prints, part] of [[plain, shown], [shock, 1 - shown]] as const) {
    if (part <= 0) continue;
    ctx.globalAlpha = dryness(press) * part;
    ctx.drawImage(prints[DRY]!, 0, 0);
  }
  if (level > 0 && press > 0) {
    soak(mode === 'shock' ? shock : plain, level);
    ctx.globalAlpha = press;
    ctx.drawImage(layer, 0, 0);
  }
  if (shown > 0 && near > 0) {
    soak(shock, next, near);
    ctx.globalAlpha = shown;
    ctx.drawImage(layer, 0, 0);
  }
  ctx.globalAlpha = 1;
}

/** How far a strip strays sideways at full level, in print pixels. */
function tremble(mode: Ink['mode'], y: number, time: number) {
  if (mode === 'shock') return (hash(y, Math.floor(time / 45)) - 0.5) * (hash(Math.floor(y / 40), Math.floor(time / 90)) > 0.6 ? 44 : 9);
  if (mode === 'sound') return 7 * Math.sin(y * 0.03 - time * 0.012);
  return 8 * Math.sin(y * 0.21 - time * 0.075) * Math.sin(time * 0.02 + y * 0.013);
}

/** Paper grain as a CSS variable on the root. */
export function applyGrain() {
  const c = document.createElement('canvas');
  c.width = c.height = 120;
  const g = c.getContext('2d')!;
  const d = g.createImageData(120, 120);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 80;
    d.data[i + 3] = hash(i, 18) * 108;
  }
  g.putImageData(d, 0, 0);
  document.documentElement.style.setProperty('--grain', `url(${c.toDataURL()})`);
}
