// How the colours of the app look to each kind of eyes, and how far apart they are then. Only tests and scripts use it.
import type { Theme, Vision } from './theme';

/** Red, green and blue as the screen takes them, from 0 to 1. */
export type Rgb = readonly [number, number, number];
type Matrix = readonly [Rgb, Rgb, Rgb];
export type Paper = Exclude<Theme, 'auto'>;

/** The ones who confuse some hues, wholly or in part. */
export const PARTIAL = ['protan', 'deutan', 'tritan', 'protanomaly', 'deuteranomaly', 'tritanomaly'] as const;
/** Everybody. Who sees no colour is there twice: by luminance, as the greyscale of a phone, and as the rods alone see, for which red is dark. */
export const EYES = ['normal', ...PARTIAL, 'mono', 'rod'] as const;
export type Eyes = (typeof EYES)[number];

const each = (c: Rgb, fn: (part: number, i: number) => number): Rgb => [fn(c[0], 0), fn(c[1], 1), fn(c[2], 2)];
const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = ([r, g, b]: Matrix, c: Rgb): Rgb => [dot(r, c), dot(g, c), dot(b, c)];

export function rgb(hex: string): Rgb {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!parts) throw new Error(`Not a colour as #rrggbb: ${hex}`);
  return [1, 2, 3].map((i) => parseInt(parts[i]!, 16) / 255) as unknown as Rgb;
}
export const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');

export const toLight = (c: Rgb) => each(c, (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
export const fromLight = (c: Rgb) => each(c, (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const LUMINANCE: Rgb = [0.2126, 0.7152, 0.0722];
/** Scotopic weights of the primaries of a screen. An approximation: read it as a direction. */
const RODS: Rgb = [0.0329, 0.7653, 0.2018];

/**
 * Brettel, Viénot and Mollon 1997 in linear sRGB, as worked out by DaltonLens (libDaltonLens, public domain): two half planes, and
 * which side of the third vector a colour is on says which one it falls to. Unlike the matrices of Machado 2009 it also holds for tritanopia.
 */
const PLANES: Record<'protan' | 'deutan' | 'tritan', readonly [Matrix, Matrix, Rgb]> = {
  protan: [
    [[0.1498, 1.19548, -0.34528], [0.10764, 0.84864, 0.04372], [0.00384, -0.0054, 1.00156]],
    [[0.1457, 1.16172, -0.30742], [0.10816, 0.85291, 0.03892], [0.00386, -0.00524, 1.00139]],
    [0.00048, 0.00393, -0.00441],
  ],
  deutan: [
    [[0.36477, 0.86381, -0.22858], [0.26294, 0.64245, 0.09462], [-0.02006, 0.02728, 0.99278]],
    [[0.37298, 0.88166, -0.25464], [0.25954, 0.63506, 0.1054], [-0.0198, 0.02784, 0.99196]],
    [-0.00281, -0.00611, 0.00892],
  ],
  tritan: [
    [[1.01277, 0.13548, -0.14826], [-0.01243, 0.86812, 0.14431], [0.07589, 0.805, 0.11911]],
    [[0.93678, 0.18979, -0.12657], [0.06154, 0.81526, 0.1232], [-0.37562, 1.12767, 0.24796]],
    [0.03901, -0.02788, -0.01113],
  ],
};

const planes = (which: keyof typeof PLANES) => (c: Rgb) => {
  const [one, other, side] = PLANES[which];
  return times(dot(side, c) >= 0 ? one : other, c);
};
const grey = (weights: Rgb) => (c: Rgb) => each(c, () => dot(weights, c));

/** What each kind of eyes makes of a colour in linear light. */
const SEEN: Record<Eyes, (c: Rgb) => Rgb> = {
  normal: (c) => c,
  protan: planes('protan'),
  deutan: planes('deutan'),
  tritan: planes('tritan'),
  // Machado, Oliveira and Fernandes 2009, at a severity of 0.6. They leave the third out, so it is as much of the whole one.
  protanomaly: (c) => times([[0.38545, 0.769005, -0.154455], [0.100526, 0.829802, 0.069673], [-0.007442, -0.02219, 1.029632]], c),
  deuteranomaly: (c) => times([[0.498864, 0.674741, -0.173604], [0.205199, 0.754872, 0.039929], [-0.011131, 0.030969, 0.980162]], c),
  tritanomaly: (c) => each(planes('tritan')(c), (v, i) => 0.6 * v + 0.4 * c[i]!),
  mono: grey(LUMINANCE),
  rod: grey(RODS),
};
/** The colour that somebody who sees every colour would have to look at to see the same. */
export const seenBy = (eyes: Eyes, c: Rgb): Rgb => fromLight(SEEN[eyes](toLight(c)));

/** CIELAB in the white of a screen: lightness from 0 to 100, and two axes of colour. */
export function lab(c: Rgb): Rgb {
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const xyz = times([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.072175], [0.0193339, 0.119192, 0.9503041]], toLight(c));
  const [x, y, z] = [f(xyz[0] / 0.95047), f(xyz[1]), f(xyz[2] / 1.08883)];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** How far apart two colours are for those eyes, by CIEDE2000: 1 is hardly seen side by side, black and white are at 100. */
export function apart(eyes: Eyes, one: Rgb, other: Rgb) {
  const RAD = Math.PI / 180;
  const [[l1, a1, b1], [l2, a2, b2]] = [lab(seenBy(eyes, one)), lab(seenBy(eyes, other))];
  const far = (c: number) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const g = 1.5 - far((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) / 2;
  const [c1, c2] = [Math.hypot(a1 * g, b1), Math.hypot(a2 * g, b2)];
  const turn = (a: number, b: number) => (a || b ? (Math.atan2(b, a) / RAD + 360) % 360 : 0);
  const [h1, h2] = [turn(a1 * g, b1), turn(a2 * g, b2)];
  const both = c1 * c2 > 0, wide = Math.abs(h1 - h2) > 180;
  const dh = both ? h2 - h1 - (wide ? 360 * Math.sign(h2 - h1) : 0) : 0;
  const h = !both ? h1 + h2 : (h1 + h2 + (wide ? (h1 + h2 < 360 ? 360 : -360) : 0)) / 2;
  const l = (l1 + l2) / 2, c = (c1 + c2) / 2;
  const t = 1 - 0.17 * Math.cos((h - 30) * RAD) + 0.24 * Math.cos(2 * h * RAD) + 0.32 * Math.cos((3 * h + 6) * RAD) - 0.2 * Math.cos((4 * h - 63) * RAD);
  const dl = (l2 - l1) / (1 + (0.015 * (l - 50) ** 2) / Math.sqrt(20 + (l - 50) ** 2));
  const dc = (c2 - c1) / (1 + 0.045 * c);
  const dH = (2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * RAD)) / (1 + 0.015 * c * t);
  const twist = -2 * far(c) * Math.sin(60 * RAD * Math.exp(-(((h - 275) / 25) ** 2)));
  return Math.sqrt(dl ** 2 + dc ** 2 + dH ** 2 + twist * dc * dH);
}
/** How far apart they are by hue and saturation alone. */
export function hueApart(eyes: Eyes, one: Rgb, other: Rgb) {
  const [p, q] = [lab(seenBy(eyes, one)), lab(seenBy(eyes, other))];
  return Math.hypot(p[1] - q[1], p[2] - q[2]);
}
/** WCAG 2.2, from 1 to 21. */
export function contrast(a: Rgb, b: Rgb) {
  const [low, high] = [a, b].map((c) => dot(LUMINANCE, toLight(c))).sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const ONE = /:root|\[data-(theme|vision)='(\w+)'\]/g;
/**
 * The colours that styles.css gives to one look, by their names without the dashes: what the rules for `:root`, `data-theme` and
 * `data-vision` say, the one that asks for more first. A value that is not a plain colour is left out, so asking for it fails.
 */
export function palette(css: string, theme: Paper, vision: Vision) {
  const is: Record<string, string> = { theme, vision };
  const found = new Map<string, { value: string; weight: number }>();
  for (const [, selectors, body] of css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
    for (const selector of selectors!.split(',').map((s) => s.trim())) {
      const parts = [...selector.matchAll(ONE)];
      if (!parts.length || selector.replace(ONE, '') || !parts.every(([, of, value]) => !of || is[of] === value)) continue;
      for (const [, name, value] of body!.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\s*(?:;|$)/gi))
        if ((found.get(name!)?.weight ?? 0) <= parts.length) found.set(name!, { value: value!, weight: parts.length });
    }
  return (name: string): Rgb => {
    const colour = found.get(name);
    if (!colour) throw new Error(`styles.css has no colour --${name} in ${theme}, ${vision}`);
    return rgb(colour.value);
  };
}
