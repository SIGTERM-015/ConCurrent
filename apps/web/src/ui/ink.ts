// The pressed fingerprint, generated once into an offscreen canvas, plus the paper grain.
import { clamp } from '../control/gesture';
import { isDark } from './theme';

export const PRINT_W = 510;
export const PRINT_H = 620;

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

let master: HTMLCanvasElement | null = null;
let url = '';

/** The print at full resolution. Built on first use and cached. */
export function printCanvas(): HTMLCanvasElement {
  if (master) return master;
  master = document.createElement('canvas');
  master.width = PRINT_W;
  master.height = PRINT_H;
  const ctx = master.getContext('2d')!;
  const px = ctx.createImageData(PRINT_W, PRINT_H);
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
      const alpha =
        clamp((crest + 0.3 + (broad - 0.5) * 0.7 + (speck - 0.5) * 0.38) * 2.1) * edge * cracks * pore * (0.65 + 0.35 * speck) *
        clamp((1.15 - outline) * 2.9, 0.26, 1);
      const id = 4 * (i + j * PRINT_W);
      px.data[id] = 68 + 23 * broad;
      px.data[id + 1] = 24 + 22 * broad;
      px.data[id + 2] = 52 + 20 * broad;
      px.data[id + 3] = 255 * alpha;
    }
  }
  ctx.putImageData(px, 0, 0);
  return master;
}

/** The print as an image URL, for small static uses (people rows). */
export function printURL(): string {
  return (url ||= printCanvas().toDataURL());
}

const tinted = new Map<string, HTMLCanvasElement>();

/** The same print in another ink. */
function tint(color: string): HTMLCanvasElement {
  const done = tinted.get(color);
  if (done) return done;
  const canvas = Object.assign(document.createElement('canvas'), { width: PRINT_W, height: PRINT_H });
  tinted.set(color, canvas);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(printCanvas(), 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, PRINT_W, PRINT_H);
  return canvas;
}

/** The everyday ink and the red one of Electro. */
const inks = () => (isDark() ? { plain: tint('#dccdbd'), electro: tint('#ec6a3e') } : { plain: printCanvas(), electro: tint('#a02c12') });

export type Ink = {
  /** Where the ink starts, as a fraction of the print. */
  x: number;
  y: number;
  /** How far it has spread: 0 is dry, 1 is the whole print. */
  level: number;
  /** 0 at rest, 1 under a finger. */
  press: number;
  /** Rings running out from the finger, each by its age from 0 to 1. */
  ripples: readonly number[];
  mode: 'vibrate' | 'sound' | 'shock' | null;
  /** Before a shock: how much of the print shows it, the level that comes and how near it is, all from 0 to 1. */
  before?: { shown: number; level: number; near: number };
  /** Milliseconds, or null for a print that does not tremble. */
  time: number | null;
};

let layer: HTMLCanvasElement | null = null;
const STRIP = 3;

/** How far from the finger the ink of a level gets. */
const reachOf = (level: number) => PRINT_H * (0.14 + 0.92 * level ** 0.85);

/**
 * The print as a gauge: ink spreads from the finger with the level, swells the ridges, warms up and trembles. The
 * vibration before a shock is in the everyday ink, and then the red one grows from the finger to where the shock will be.
 */
export function drawInk(ctx: CanvasRenderingContext2D, ink: Ink) {
  layer ??= Object.assign(document.createElement('canvas'), { width: PRINT_W, height: PRINT_H });
  const wet = layer.getContext('2d')!;
  const { level, press, time } = ink;
  const { shown, level: next, near } = ink.before ?? { shown: 0, level: 0, near: 0 };
  const cx = ink.x * PRINT_W, cy = ink.y * PRINT_H;
  const heat = ink.mode === 'shock' ? 1 - shown : 0.75 * level ** 2;
  const mode = shown > 0.5 ? 'vibrate' : ink.mode;
  const { plain, electro } = inks();

  /** Presses the print onto the layer in one mix of inks, as far as they have spread. */
  const soak = (heat: number, reach: number) => {
    wet.globalCompositeOperation = 'source-over';
    wet.clearRect(0, 0, PRINT_W, PRINT_H);
    for (let y = 0; y < PRINT_H; y += STRIP) {
      const far = (y - cy) / PRINT_H;
      let swell = (0.03 + 0.12 * level) * press * Math.exp(-(far ** 2) / 0.05);
      for (const age of ink.ripples) swell += 0.07 * (1 - age) * Math.exp(-((Math.abs(far) - age) ** 2) / 0.002);
      const w = PRINT_W * (1 + swell);
      const x = (PRINT_W - w) * ink.x + (time === null ? 0 : tremble(mode, y, time) * level * press);
      for (const [src, alpha] of [[plain, 1 - heat], [electro, heat]] as const) {
        if (alpha <= 0) continue;
        wet.globalAlpha = alpha;
        wet.drawImage(src, 0, y, PRINT_W, STRIP, x, y, w, STRIP);
      }
    }
    wet.globalAlpha = 1;
    wet.globalCompositeOperation = 'destination-in';
    const edge = wet.createRadialGradient(cx, cy, 0, cx, cy, reach);
    edge.addColorStop(0, '#000');
    edge.addColorStop(0.72, '#000');
    edge.addColorStop(1, '#0000');
    wet.fillStyle = edge;
    wet.fillRect(0, 0, PRINT_W, PRINT_H);
  };

  ctx.clearRect(0, 0, PRINT_W, PRINT_H);
  for (const [src, alpha] of ink.mode === 'shock' ? ([[plain, shown], [electro, 1 - shown]] as const) : ([[plain, 1]] as const)) {
    ctx.globalAlpha = (0.34 - 0.12 * press) * alpha;
    ctx.drawImage(src, 0, 0);
  }
  ctx.globalAlpha = 1;
  if (level > 0) {
    soak(heat, reachOf(level));
    ctx.globalAlpha = 0.72 + 0.28 * press;
    ctx.drawImage(layer, 0, 0);
    // Wet ink is stronger. Past the middle it soaks in twice.
    ctx.globalAlpha = press * clamp((level - 0.35) * 1.2);
    ctx.drawImage(layer, 0, 0);
  }
  if (shown > 0 && near > 0) {
    soak(1, reachOf(next) * near);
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
