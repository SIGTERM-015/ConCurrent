// The pressed fingerprint, generated once into an offscreen canvas, plus the paper grain.
import { clamp } from '../control/gesture';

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

/** The print as an image URL, for small static uses (people rows, widgets). */
export function printURL(): string {
  return (url ||= printCanvas().toDataURL());
}

let electro: HTMLCanvasElement | null = null;

/** The same print in the red ink of Electro. */
function electroCanvas(): HTMLCanvasElement {
  if (electro) return electro;
  electro = document.createElement('canvas');
  electro.width = PRINT_W;
  electro.height = PRINT_H;
  const ctx = electro.getContext('2d')!;
  ctx.drawImage(printCanvas(), 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#a02c12';
  ctx.fillRect(0, 0, PRINT_W, PRINT_H);
  return electro;
}

/** Draw the print, widening ridges in a band around the contact point like wet ink under a finger. */
export function drawPressed(ctx: CanvasRenderingContext2D, contactY: number, load: number | null, shock: boolean) {
  const src = shock ? electroCanvas() : printCanvas();
  ctx.clearRect(0, 0, PRINT_W, PRINT_H);
  if (load === null) {
    ctx.drawImage(src, 0, 0);
    return;
  }
  const cy = contactY * PRINT_H;
  for (let y = 0; y < PRINT_H; y += 3) {
    const spread = Math.exp(-((y - cy) ** 2) / (PRINT_H * PRINT_H * 0.042));
    const w = PRINT_W * (1 + load * spread);
    ctx.drawImage(src, 0, y, PRINT_W, 3, (PRINT_W - w) / 2, y, w, 3);
  }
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
