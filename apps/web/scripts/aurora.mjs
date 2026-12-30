// Paints the second sky of a nightly, the northern lights, in light and in dark: the night with its stars, and in front of
// it the curtains, which src/styles.css unrolls. It draws ray by ray, which no SVG does. Run after changing it, and it
// writes public/nightly/aurora: node scripts/aurora.mjs
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { cut, SHARP, SOFT } from './skies.mjs';

const out = new URL('../public/nightly/aurora/', import.meta.url);
// The same 1800 by 150 as the dusk, with the moon at 1452, 34. A phone shows from 960 to 1600, a computer all of it.
const WIDTH = 1800, HEIGHT = 150, MOON = [1452, 34];

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
/** Always the same chance, so the picture is the same each time. */
const chance = (n) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 2 ** 32; };
const noise = (x, seed) => { const i = Math.floor(x), at = (n) => chance(n + seed * 7919); return at(i) + (at(i + 1) - at(i)) * smooth(0, 1, x - i); };

/** Each curtain by its hem, which turns back on itself where it folds. The first one is the farthest. */
const CURTAINS = [
  { gain: 0.42, tall: 44, hem: [[560, 74], [760, 62], [980, 70], [1180, 58], [1330, 66], [1470, 74], [1640, 62], [1860, 66]] },
  { gain: 1, tall: 62, hem: [[330, 88], [470, 101], [620, 108], [790, 99], [930, 90], [1040, 94], [1132, 97], [1172, 90], [1142, 82], [1096, 83], [1084, 93], [1124, 106], [1214, 115], [1330, 112], [1440, 100], [1540, 95], [1606, 90], [1592, 82], [1546, 82], [1532, 92], [1572, 105], [1670, 112], [1860, 100]] },
];
/** Points of a soft line through all of them, one unit apart. */
function along(points) {
  const path = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]];
    const steps = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) * 4);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      path.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)));
    }
  }
  let far = 0;
  return path.map((p, i) => [...p, i ? (far += Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1])) : 0, i ? Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0]);
}

/** How much light there is in each pixel: the green of the hem, and the violet that it ends in. */
function curtains(scale) {
  const w = WIDTH * scale, h = HEIGHT * scale, green = new Float32Array(w * h), violet = new Float32Array(w * h);
  CURTAINS.forEach(({ gain, tall, hem }, n) => {
    for (const [x, y, far, step] of along(hem)) {
      const fine = 0.55 * noise(far / 3.2, n + 1) + 0.45 * noise(far / 9, n + 11), wide = noise(far / 70, n + 21);
      const near = smooth(80, 108, y); // What folds back is farther away: weaker and shorter.
      const light = gain * step * scale * (0.4 + 1.5 * fine ** 2) * (0.45 + 0.85 * wide) * (0.5 + 0.5 * near) * smooth(hem[0][0], hem[0][0] + 620, x);
      const up = tall * (0.6 + 0.4 * near) * (0.7 + 0.6 * noise(far / 24, n + 31));
      for (let row = Math.min(h - 1, Math.ceil((y + 5) * scale)); row >= 0; row--) {
        const d = y - row / scale, px = (x + (Math.max(0, d) * (x - 1250)) / 3400) * scale, col = Math.floor(px), part = px - col;
        if (col < 0 || col >= w - 1) continue;
        const above = Math.max(0, d), k = light * smooth(-5, 4, d), at = row * w + col;
        const g = k * (0.62 * Math.exp(-above / (up * 0.17)) + 0.5 * Math.exp(-above / (up * 0.55))), v = k * 0.34 * Math.exp(-(((above - up) / (up * 0.5)) ** 2));
        green[at] += g * (1 - part), green[at + 1] += g * part;
        violet[at] += v * (1 - part), violet[at + 1] += v * part;
      }
    }
  });
  for (const layer of [green, violet]) for (let pass = 0; pass < 2; pass++) for (const next of [1, w]) {
    const from = layer.slice();
    for (let i = w; i < from.length - w; i++) layer[i] = (from[i - next] + 2 * from[i] + from[i + next]) / 4;
  }
  return { w, h, green, violet };
}

const THEMES = {
  // Ink on paper: the sky is a wash that lets the paper through.
  light: {
    night: [[0, '#93a3c6', 0.8], [0.3, '#a3bfcb', 0.66], [0.62, '#c6dfcb', 0.46], [1, '#eef0d6', 0]],
    violet: '#8a6fae', green: '#4aa596', hem: '#2a9678', most: 0.84, words: 0.3, star: '#fffdf4', bright: 1, size: 1.25,
  },
  dark: {
    night: [[0, '#101d3d', 0.98], [0.4, '#0d3040', 0.88], [0.7, '#103b3c', 0.55], [1, '#1a2024', 0]],
    violet: '#74509e', green: '#2a9a88', hem: '#8df0bc', most: 0.86, words: 0.42, star: '#fff3dc', bright: 0.9, size: 1,
  },
};

/** The colour of the air, from the top down, and the stars. */
function night({ night: stops, star, bright, size }, scale) {
  const w = WIDTH * scale, h = HEIGHT * scale, pixels = Buffer.alloc(w * h * 4), air = stops.map(([at, colour, alpha]) => [at, [...hex(colour), alpha]]);
  for (let y = 0; y < h; y++) {
    const at = y / h, i = Math.max(1, air.findIndex(([stop]) => stop > at)), [[a, above], [b, below]] = [air[i - 1], air[i]];
    const [r, g, bl, alpha] = mix(above, below, (at - a) / (b - a));
    for (let x = 0; x < w; x++) pixels.set([r, g, bl, alpha * 255 * (0.25 * smooth(0, 700, x / scale) + 0.75 * smooth(350, 1400, x / scale))], (y * w + x) * 4);
  }
  const colour = hex(star);
  for (let n = 0; n < 200; n++) {
    const x = WIDTH * (1 - 0.88 * chance(n * 5 + 1) ** 1.4), y = 4 + 116 * chance(n * 5 + 2) ** 1.25, big = chance(n * 5 + 3) ** 3.5;
    if (Math.hypot(x - MOON[0], y - MOON[1]) < 34) continue;
    // Where the words of the header are, only dust.
    const words = y > 26 && y < 78, r = (0.42 + 0.6 * (words ? big / 3 : big)) * size * scale, light = bright * (words ? 0.3 : 0.55 + 0.45 * big);
    const ray = big > 0.5 && !words ? 2.2 * size * scale : 0, reach = Math.ceil(Math.max(r * 2.5, ray * 3.5));
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      const col = Math.round(x * scale) + dx, row = Math.round(y * scale) + dy;
      if (col < 0 || row < 0 || col >= w || row >= h) continue;
      const cross = ray && Math.max(Math.exp(-Math.abs(dx) / ray - dy * dy), Math.exp(-Math.abs(dy) / ray - dx * dx));
      const a = light * Math.max(Math.exp(-(dx * dx + dy * dy) / (r * r)), 0.8 * cross), i = (row * w + col) * 4, under = (pixels[i + 3] / 255) * (1 - a), all = a + under;
      if (a > 0.02) pixels.set([...colour.map((c, k) => (c * a + pixels[i + k] * under) / all), all * 255], i);
    }
  }
  return { w, h, pixels };
}

function lights({ violet: top, green: body, hem, most, words }, { w, h, green, violet }) {
  const pixels = Buffer.alloc(w * h * 4), [t, b, e] = [top, body, hem].map(hex);
  for (let i = 0; i < w * h; i++) {
    const all = green[i] + violet[i];
    const x = ((i % w) * WIDTH) / w, y = (Math.floor(i / w) * HEIGHT) / h;
    // Around the moon there is air, and the brightest is under the words of the header, not behind them.
    const far = 0.35 + 0.65 * smooth(14, 60, Math.hypot(x - MOON[0], y - MOON[1])), clear = smooth(74, 90, y);
    const calm = 1 - words * smooth(14, 30, y) * (1 - clear);
    pixels.set([...mix(mix(b, e, clear * smooth(0.3, 1.3, green[i])), t, all && violet[i] / all), most * (1 - Math.exp(-1.15 * all)) * far * calm * 255], i * 4);
  }
  return { w, h, pixels };
}

const browser = await chromium.launch();
const page = await browser.newPage();
const glow = curtains(4 / 3);
for (const [theme, colours] of Object.entries(THEMES))
  for (const [name, { w, h, pixels }, sizes] of [['night', night(colours, 2), SHARP], ['lights', lights(colours, glow), SOFT]]) {
    const whole = await page.evaluate(([raw, w, h]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(atob(raw), (c) => c.charCodeAt(0)), w, h), 0, 0);
      return canvas.toDataURL('image/png');
    }, [pixels.toString('base64'), w, h]);
    for (const [size, how] of Object.entries(sizes)) {
      const file = Buffer.from(await page.evaluate(cut, [whole, how, 0.67]), 'base64');
      await writeFile(new URL(`${name}-${theme}-${size}.webp`, out), file);
      console.log(`${name}-${theme}-${size}.webp ${file.length}`);
    }
  }
await browser.close();
