// The big print in every look, as each kind of eyes sees it. The colours by themselves are in src/ui/sight.test.ts.
import { describe, expect, it } from 'vitest';
import { apart, contrast, EYES, lab, PARTIAL, seenBy } from '../src/ui/sight.ts';
import { measure, withPrints } from './prints.mjs';

const PORT = Number(process.env.PORT ?? 4200) + 60;
const lowest = (all) => Math.min(...all);
const median = (all) => [...all].sort((a, b) => a - b)[all.length >> 1];
const table = [];
const check = (where, what, value, least) => {
  table.push(`${where} | ${what} | ${value.toFixed(1)} | ${least}`);
  expect(value, `${where}: ${what}`).toBeGreaterThanOrEqual(least);
};

describe.each(['light', 'dark'])('%s', (theme) => {
  it('the level is seen in how much ink there is, and the two inks are not mistaken, by anybody', () =>
    withPrints(PORT, async (page) => {
      for (const vision of ['normal', 'cvd', 'achroma']) {
        const seen = await measure(page, theme, vision);
        const where = `${theme} ${vision}`;
        for (const mode of ['vibrate', 'shock']) {
          const { rest, held } = seen[mode];
          // Under the finger, where the ink always is. The whole print is easier: there it also spreads.
          for (const zone of ['under', 'whole']) {
            const light = held.map((one) => lab(one[zone])[0]);
            const ways = light.slice(1).map((l, i) => Math.sign(l - light[i]));
            expect(new Set(ways).size, `${where} ${mode}: one way`).toBe(1);
            check(where, `${mode}, L* from 20 to 100 %, ${zone}`, Math.abs(light.at(-1) - light[0]), 20);
            for (const eyes of EYES) for (let i = 1; i < held.length; i++) expect(apart(eyes, held[i][zone], held[i - 1][zone]), `${where} ${mode} ${zone} step ${i}, ${eyes}`).toBeGreaterThanOrEqual(3);
            check(where, `${mode}, smallest step, ${zone}`, lowest(EYES.flatMap((eyes) => held.slice(1).map((one, i) => apart(eyes, one[zone], held[i][zone])))), 3);
          }
          check(where, `${mode}, ridge against valley`, lowest(EYES.flatMap((eyes) => held.map(({ windows }) => median(windows.map(([ridge, valley]) => contrast(seenBy(eyes, ridge), seenBy(eyes, valley))))))), 1.7);
          check(where, `${mode}, at rest against 20 %`, lowest(EYES.map((eyes) => apart(eyes, rest.under, held[0].under))), 3);
        }
        const mixed = (eyes) => lowest(seen.vibrate.held.flatMap((one) => seen.shock.held.map((other) => apart(eyes, one.under, other.under))));
        if (vision === 'cvd') check(where, 'any vibration against any Electro', lowest(PARTIAL.map(mixed)), theme === 'light' ? 8 : 20);
        if (vision === 'achroma')
          for (const [name, one, other] of [['at rest', seen.vibrate.rest, seen.shock.rest], ...seen.vibrate.held.map((one, i) => [`at ${20 * (i + 1)} %`, one, seen.shock.held[i]])]) {
            const differ = one.shape.filter((ink, i) => ink !== other.shape[i]).length / one.shape.length;
            check(where, `shape of Electro ${name}, % of the print that differs`, 100 * differ, 20);
          }
      }
      if (process.env.TABLE) console.log(table.splice(0).join('\n'));
    }), 60_000);
});

it('the lights beside the name are told apart by their shape, in greyscale and at their size', () =>
  withPrints(PORT, async (page) => {
    for (const theme of ['light', 'dark']) {
      const shapes = [];
      for (const light of ['', 'good', 'half', 'busy']) {
        await page.evaluate(([theme, light]) => {
          window.app.setTheme(theme);
          document.body.innerHTML = `<i class="dot ${light}" style="display:block;margin:20px;filter:grayscale(1)"></i>`;
        }, [theme, light]);
        const png = (await page.screenshot({ clip: { x: 18, y: 18, width: 14, height: 14 } })).toString('base64');
        shapes.push(
          await page.evaluate(async (png) => {
            const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
            const ctx = Object.assign(document.createElement('canvas'), { width: 14, height: 14 }).getContext('2d');
            ctx.drawImage(image, 0, 0);
            const grey = [...ctx.getImageData(0, 0, 14, 14).data].filter((_, i) => i % 4 === 0);
            // How much each pixel has of the light, so that only the shape counts.
            const paper = grey[0], most = Math.max(...grey.map((v) => Math.abs(v - paper)));
            return grey.map((v) => Math.abs(v - paper) / most);
          }, png),
        );
      }
      for (const [i, one] of shapes.entries())
        for (const other of shapes.slice(i + 1)) expect(one.reduce((sum, v, j) => sum + Math.abs(v - other[j]), 0), `${theme}, pixels`).toBeGreaterThan(12);
    }
  }));
