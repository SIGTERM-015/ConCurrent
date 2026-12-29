// The big print as `drawInk` leaves it on the paper, measured pixel by pixel in the real colours of each look.
import { chromium } from 'playwright';
import { createServer } from 'vite';

const PAGE = `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><script type="module">
  import * as ink from '/src/ui/ink.ts'; import * as theme from '/src/ui/theme.ts'; import * as sight from '/src/ui/sight.ts';
  window.app = { ...ink, ...theme, ...sight };
</script></body></html>`;

/** Runs `use` with a page that has the modules of the app and its styles, but not the app. */
export async function withPrints(port, use) {
  const root = new URL('..', import.meta.url).pathname;
  const server = await createServer({ root, logLevel: 'error', server: { port, strictPort: true, hmr: false } });
  const browser = await chromium.launch();
  try {
    await server.listen();
    const page = await browser.newPage();
    await page.route('**/prints', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
    await page.goto(`http://localhost:${port}/prints`);
    await page.waitForFunction(() => window.app);
    return await use(page);
  } finally {
    await browser.close();
    await server.close();
  }
}

export const LEVELS = [0.2, 0.4, 0.6, 0.8, 1];

/**
 * For each mode and state, the mean colour of the whole print and of what is under the finger, and in small windows there the
 * colour of a ridge and of the valley beside it. `shape` is where there is
 * more ink than in the middle, whatever its colour.
 */
export const measure = (page, theme, vision) =>
  page.evaluate(
    ([theme, vision, levels]) => {
      const { drawInk, PRINT_W: W, PRINT_H: H, color, setTheme, setVision, fromLight, toLight } = window.app;
      setTheme(theme);
      setVision(vision);
      const ctx = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
      const mean = (all) => fromLight(all.reduce((sum, c) => sum.map((v, i) => v + c[i]), [0, 0, 0]).map((v) => v / all.length));
      const look = (mode, level, press) => {
        drawInk(ctx, { x: 0.5, y: 0.57, level, press, ripples: [], mode, time: null });
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = color('paper');
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
        const { data } = ctx.getImageData(0, 0, W, H);
        const at = (x, y) => toLight([0, 1, 2].map((i) => data[4 * (x + y * W) + i] / 255));
        const whole = [], under = [], windows = [];
        for (let y = 0; y < H; y += 2)
          for (let x = 0; x < W; x += 2) {
            if (Math.hypot((x / W - 0.51) / 0.36, (y / H - 0.49) / 0.41) < 1) whole.push(at(x, y));
            if (Math.abs(x - 255) < 85 && Math.abs(y - 350) < 85) under.push(at(x, y));
          }
        const paper = at(0, 0);
        const inked = (c) => Math.hypot(...c.map((v, i) => v - paper[i]));
        for (let top = 270; top < 430; top += 20)
          for (let left = 175; left < 335; left += 20) {
            const all = Array.from({ length: 400 }, (_, i) => at(left + (i % 20), top + Math.floor(i / 20))).sort((a, b) => inked(b) - inked(a));
            windows.push([mean(all.slice(0, 100)), mean(all.slice(-100))]);
          }
        const all = whole.map(inked), middle = all.reduce((sum, v) => sum + v, 0) / all.length;
        const shape = all.map((v) => v > middle);
        return { whole: mean(whole), under: mean(under), windows, shape };
      };
      return Object.fromEntries(['vibrate', 'shock'].map((mode) => [mode, { rest: look(mode, 0, 0), held: levels.map((level) => look(mode, level, 1)) }]));
    },
    [theme, vision, LEVELS],
  );
