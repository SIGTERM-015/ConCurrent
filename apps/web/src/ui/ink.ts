// The pressed fingerprint, generated once into an offscreen canvas, plus the paper grain.
import { clamp } from '../control/gesture';
import { whenIdle } from './idle';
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
let url = '', tornUrl = '';

// The screen waits for the first print, on the thread that reads the finger. So what repeats along a row or a column is worked
// out once for each, and not for every pixel.

/** From the middle of the print, as a part of its size. */
const across = (i: number) => (i - PRINT_W * 0.51) / (PRINT_W * 0.389), down = (j: number) => (j - PRINT_H * 0.49) / (PRINT_H * 0.435);
const columns = (at: (i: number) => number) => Float64Array.from({ length: PRINT_W }, (_, i) => at(i));
/** The print leans a little: `x` and `y` of the drawing are these parts of the column and of the row. */
const X = [0.985, 0.235] as const, Y = [-0.16, 0.985] as const;

/** `sin(ax * x + ay * y + from)` along each row. */
function wave(ax: number, ay: number, from = 0) {
  const u = ax * X[0] + ay * Y[0], v = ax * X[1] + ay * Y[1];
  const sin = columns((i) => Math.sin(u * across(i))), cos = columns((i) => Math.cos(u * across(i))), row = new Float64Array(PRINT_W);
  return (j: number) => {
    const s = Math.sin(v * down(j) + from), c = Math.cos(v * down(j) + from);
    for (let i = 0; i < PRINT_W; i++) row[i] = sin[i]! * c + cos[i]! * s;
    return row;
  };
}
/** Soft noise along each row, with a new value every `1 / scale` pixels. */
function noise(scale: number) {
  const cell = columns((i) => Math.floor(i * scale)), part = columns((i) => smooth(i * scale - Math.floor(i * scale)));
  const line = new Float64Array(cell[PRINT_W - 1]! + 2), row = new Float64Array(PRINT_W);
  return (j: number) => {
    const b = Math.floor(j * scale), v = smooth(j * scale - b);
    for (let a = 0; a < line.length; a++) line[a] = hash(a, b) * (1 - v) + hash(a, b + 1) * v;
    for (let i = 0; i < PRINT_W; i++) row[i] = line[cell[i]!]! * (1 - part[i]!) + line[cell[i]! + 1]! * part[i]!;
    return row;
  };
}
/** A soft line of this width. Further away there is nothing that an image can keep. */
const crease = (far: number, width: number) => (Math.abs(far) < 5 * width ? Math.exp(-((far / width) ** 2)) : 0);

/** How much ink each way to press leaves on each pixel, the colour that it varies in, and from where to where there is any in each row. */
type Made = { alphas: Uint8ClampedArray[]; colours: Uint32Array; spans: Uint16Array };
/** Row by row, so that it can be done a little at a time. */
function making() {
  const alphas = PRESSES.map(() => new Uint8ClampedArray(PRINT_W * PRINT_H)), colours = new Uint32Array(PRINT_W * PRINT_H), spans = new Uint16Array(2 * PRINT_H);
  const waves = { rim: wave(4, -4), lean: wave(0, 3, 0.6), sway: wave(5, -2), roll: wave(5, 0), arch: wave(3, 0.7, Math.PI / 2), drift: wave(7, 13), fold1: wave(4, 0), fold2: wave(7, 0) };
  const wide = noise(0.016), close = noise(0.08);
  const row = (j: number) => {
    const [rim, lean, sway, roll, arch, drift, fold1, fold2] = [waves.rim(j), waves.lean(j), waves.sway(j), waves.roll(j), waves.arch(j), waves.drift(j), waves.fold1(j), waves.fold2(j)];
    const broads = wide(j), fines = close(j), v = down(j);
    let first = PRINT_W, last = 0;
    for (let i = 0; i < PRINT_W; i++) {
      const u = across(i), x = u * X[0] + v * X[1], y = u * Y[0] + v * Y[1];
      const side = x * (1 + 0.07 * y), outline = Math.sqrt(side * side + y * y) + 0.02 * rim[i]!;
      if (outline > 1.06) continue;
      // A tilted loop rises over a lower field of arches. Where they meet forms the delta.
      const bend = 0.94 * (x - 0.1 + 0.2 * lean[i]! + 0.06 * sway[i]!);
      const yy = y + 0.17 + 0.055 * roll[i]!, rise = yy * 0.7;
      const loop = Math.sqrt(bend * bend + rise * rise) + 0.12 * yy;
      const arches = 1.38 - 0.63 * y + 0.13 * x + 0.16 * arch[i]!;
      const field = Math.min(loop, arches) - 0.06 * Math.exp(-Math.abs(loop - arches) / 0.065);
      const broad = broads[i]!, fine = fines[i]!, speck = hash(i, j);
      const crest = Math.sin(field * 143 + Math.atan2(rise, bend) + 1.6 * broad + 0.55 * fine + 0.7 * drift[i]!);
      const edge = clamp((1.008 - outline + (broad - 0.5) * 0.11) * 14);
      const cracks = 1 - 0.7 * crease(y - 0.27 - 0.34 * x - 0.09 * fold1[i]!, 0.017) * (0.5 + broad * 0.5) - 0.45 * crease(y + 0.56 + 0.35 * x + 0.05 * fold2[i]!, 0.011);
      const pore = clamp((fine - 0.14) * 4.4 + 0.21);
      const ridge = crest + (broad - 0.5) * 0.7 + (speck - 0.5) * 0.38;
      const pad = 255 * edge * clamp((1.15 - outline) * 2.9, 0.26, 1), kept = cracks * pore * (0.65 + 0.35 * speck);
      if (pad === 0) continue;
      first = Math.min(first, i);
      last = i + 1;
      const id = i + j * PRINT_W;
      // Red, green and blue as they are in an image.
      colours[id] = Math.round(68 + 23 * broad) | (Math.round(24 + 22 * broad) << 8) | (Math.round(52 + 20 * broad) << 16);
      for (let n = 0; n < PRESSES.length; n++) {
        const { thick, ridge: full, valley } = PRESSES[n]!;
        alphas[n]![id] = pad * (valley + (1 - valley) * clamp(full * kept * clamp((ridge - 0.3 + 1.5 * thick) * 2.1)));
      }
    }
    spans.set([Math.min(first, last), last], 2 * j);
  };
  const made: Made = { alphas, colours, spans };
  return { made, row, done: 0 };
}
let print: ReturnType<typeof making> | null = null;
/** Goes on with it for some rows. */
function press(rows: number) {
  print ??= making();
  for (const end = Math.min(PRINT_H, print.done + rows); print.done < end; print.done++) print.row(print.done);
  return print;
}
/** Built on first use, but for what was done before, and kept. */
const pressed = () => press(PRINT_H).made;

/** The print at full resolution. */
export const printCanvas = () => inkOf(MADE_WITH).as(PLAIN);

/** The print as an image URL, for small static uses (people rows). */
export function printURL(): string {
  return (url ||= printCanvas().toDataURL());
}
/** The one of Shock for who sees no colour. */
export function tornURL(): string {
  return (tornUrl ||= inkOf('#000000', true).as(PLAIN).toDataURL());
}

/** How far a tear pulls each band of the print to a side, from -1 to 1. Some bands stay. */
const BAND = 22;
const tear = (y: number) => {
  const pull = hash(Math.floor(y / BAND), 7) * 2 - 1;
  return Math.abs(pull) < 0.25 ? 0 : pull;
};
/** How far, in print pixels, for who can only tell Shock by its shape. */
const TORN = 24;

/** The print in one ink, by the way to press. Each is painted when it is first needed. */
type Prints = { torn: boolean; soaking: boolean; as(press: number): HTMLCanvasElement; /** Paints one more of those that the big print uses. False when all of them were there. */ more(): boolean };
function inkOf(color: string, torn = false): Prints {
  const painted: HTMLCanvasElement[] = [];
  const paint = (press: number) => {
    const { alphas, colours } = pressed(), alpha = alphas[press]!;
    const image = new ImageData(PRINT_W, PRINT_H), pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < pixels.length; i++) if (alpha[i]) pixels[i] = (alpha[i]! << 24) | colours[i]!;
    let print = canvas();
    print.getContext('2d')!.putImageData(image, 0, 0);
    if (torn) {
      const whole = print;
      print = canvas();
      const ctx = print.getContext('2d')!;
      for (let y = 0; y < PRINT_H; y += BAND) ctx.drawImage(whole, 0, y, PRINT_W, BAND, TORN * tear(y), y, PRINT_W, BAND);
    }
    if (color === MADE_WITH) return print;
    const ctx = print.getContext('2d')!;
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, PRINT_W, PRINT_H);
    return print;
  };
  const as = (press: number) => (painted[press] ??= paint(press));
  const more = () => {
    const missing = PRESSES.findIndex((_, press) => press !== PLAIN && !painted[press]);
    if (missing < 0) return false;
    as(missing);
    return true;
  };
  return { torn, soaking: false, as, more };
}

/** The everyday ink, and the one that is only of Shock, from styles.css. Kept until the colours change, since every frame needs them. */
let inks: { plain: Prints; shock: Prints } | null = null;
onTheme(() => void (inks = null));

const SOME = 40;
/** Works out the print while the page waits for the server, a few rows at a time, so that Control finds it made. */
export const makeInk = () => whenIdle(() => void (press(SOME).done < PRINT_H && makeInk()));
/** The rest of an ink in use, one print at a time while nothing else happens, so that the first touch finds them painted. */
function soakLater(prints: Prints) {
  if (prints.soaking) return;
  prints.soaking = true;
  const next = () => {
    if ((prints === inks?.plain || prints === inks?.shock) && prints.more()) whenIdle(next);
  };
  whenIdle(next);
}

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
let mix: { canvas: HTMLCanvasElement; of: Prints | null; step: number } | null = null;
/** The print as wet as a strength from 0 to 1, between the two steps around it. */
function wetAs(prints: Prints, strength: number): HTMLCanvasElement {
  const step = Math.min(STEPS * strength, STEPS - 0.001), low = Math.floor(step);
  mix ??= { canvas: canvas(), of: null, step: 0 };
  if (mix.of === prints && mix.step === step) return mix.canvas;
  Object.assign(mix, { of: prints, step });
  const ctx = mix.canvas.getContext('2d')!;
  // They add up. One over the other would be more ink than either.
  ctx.globalCompositeOperation = 'copy';
  ctx.globalAlpha = 1 - step + low;
  ctx.drawImage(prints.as(WET + low), 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = step - low;
  ctx.drawImage(prints.as(WET + low + 1), 0, 0);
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
  const { plain, shock } = (inks ??= { plain: inkOf(color('print')), shock: inkOf(color('print-hot'), vision() === 'achroma') });
  /** From the finger to the end of the print that is further away, which only the highest levels reach. */
  const most = 1.25 * Math.max(cy, PRINT_H - cy);

  /**
   * Presses the ridges onto the print as strong as a level is, as far as the ink has spread. Each strip goes its own way, and
   * they are most of what a frame costs, so only the part of each that will have ink is drawn.
   */
  const soak = (prints: Prints, strength: number, alpha: number, spread = 1) => {
    const print = wetAs(prints, strength), { spans } = pressed(), slack = prints.torn ? TORN + 2 : 2;
    const reach = most * (0.13 + 0.87 * strength) * spread;
    const left = Math.max(0, Math.floor(cx - reach)), right = Math.min(PRINT_W, Math.ceil(cx + reach));
    const top = STRIP * Math.max(0, Math.floor((cy - reach) / STRIP)), bottom = Math.min(PRINT_H, Math.ceil(cy + reach));
    wet.save();
    wet.beginPath();
    wet.rect(left, top, right - left, bottom - top);
    wet.clip();
    wet.clearRect(left, top, right - left, bottom - top);
    for (let y = top; y < bottom; y += STRIP) {
      const far = (y - cy) / PRINT_H;
      let swell = (0.03 + 0.12 * level) * press * Math.exp(-(far ** 2) / 0.05);
      for (const age of ink.ripples) swell += 0.07 * (1 - age) * Math.exp(-((Math.abs(far) - age) ** 2) / 0.002);
      const wide = 1 + swell;
      const x = (PRINT_W - PRINT_W * wide) * ink.x + press * (time !== null ? tremble(mode, y, time) * level : mode === 'shock' && vision() !== 'achroma' ? tear(y) * (10 + 24 * level) : 0);
      const { first, last } = inked(spans, y);
      const from = Math.max(0, first - slack, Math.floor((left - x) / wide) - 1), to = Math.min(PRINT_W, last + slack, Math.ceil((right - x) / wide) + 1);
      if (first < last && from < to) wet.drawImage(print, from, y, to - from, STRIP, x + from * wide, y, (to - from) * wide, STRIP);
    }
    wet.globalCompositeOperation = 'destination-in';
    wet.drawImage(edgeMask(), cx - reach, cy - reach, 2 * reach, 2 * reach);
    wet.restore();
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer!, left, top, right - left, bottom - top, left, top, right - left, bottom - top);
  };

  ctx.clearRect(0, 0, PRINT_W, PRINT_H);
  for (const [prints, part] of [[plain, shown], [shock, 1 - shown]] as const) {
    if (part <= 0) continue;
    ctx.globalAlpha = dryness(press) * part;
    ctx.drawImage(prints.as(DRY), 0, 0);
    soakLater(prints);
  }
  // With Shock the vibration before it needs the everyday ink too.
  if (ink.before) soakLater(plain);
  if (level > 0 && press > 0) soak(mode === 'shock' ? shock : plain, level, press);
  if (shown > 0 && near > 0) soak(shock, next, shown, near);
  ctx.globalAlpha = 1;
}

const EDGE = 512;
let edge: HTMLCanvasElement | null = null;
/** How the ink fades where it ends. A gradient on every frame costs as much as all the strips. */
function edgeMask() {
  if (edge) return edge;
  edge = Object.assign(document.createElement('canvas'), { width: EDGE, height: EDGE });
  const ctx = edge.getContext('2d')!, fade = ctx.createRadialGradient(EDGE / 2, EDGE / 2, 0, EDGE / 2, EDGE / 2, EDGE / 2);
  fade.addColorStop(0, '#000');
  fade.addColorStop(0.8, '#000');
  fade.addColorStop(1, '#0000');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, EDGE, EDGE);
  return edge;
}

/** From where to where there is ink in a strip. */
function inked(spans: Uint16Array, y: number) {
  let first = PRINT_W, last = 0;
  for (let j = y; j < Math.min(PRINT_H, y + STRIP); j++) {
    if (!spans[2 * j + 1]) continue;
    first = Math.min(first, spans[2 * j]!);
    last = Math.max(last, spans[2 * j + 1]!);
  }
  return { first, last };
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
