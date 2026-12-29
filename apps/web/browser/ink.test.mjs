import { expect, it } from 'vitest';
import { PHONE, fingers, centre, holding, linked, open, pick, shot, until, w } from './harness.mjs';

/** Of the big print: how much ink there is under the finger, from 0 to 1, and how red it all is. Ivory is near 0.1, and the ink of Shock near 0.55. */
const ink = (page) =>
  page.locator('.touch canvas').evaluate((c) => {
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let much = 0, red = 0, green = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255, x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
      if (Math.abs(x - 255) < 60 && Math.abs(y - 340) < 60) much += alpha / 119 ** 2;
      red += data[i] * alpha;
      green += data[i + 1] * alpha;
    }
    return { much, red: 1 - green / red };
  });

it.each(['Vibración', 'Sonido', 'Electro'])('the red ink is only of Electro, and the level is how much ink there is (%s)', async (mode) => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'dark' });
  await linked(page);
  if (mode !== 'Vibración') await pick(page, mode);
  if (mode === 'Electro') await until(async () => (await ink(page)).red > 0.5);
  const touch = await fingers(page);
  const at = await centre(page.locator('.touch'));
  const { height } = await page.locator('.touch').boundingBox();
  const seen = [await ink(page)];
  await touch.down(1, at);
  for (const up of [0, 0.35, 0.95]) {
    if (up) await touch.move(1, { x: at.x, y: at.y - height * up });
    await page.waitForTimeout(500);
    seen.push(await ink(page));
    await shot(page, `ink-${mode}-${up}`);
  }
  await touch.up(1);
  for (const { red } of seen) mode === 'Electro' ? expect(red).toBeGreaterThan(0.5) : expect(red).toBeLessThan(0.15);
  const [rest, low, middle, high] = seen.map(({ much }) => much);
  expect(low).toBeGreaterThan(rest * 1.3);
  expect(middle).toBeGreaterThan(low * 1.3);
  expect(high).toBeGreaterThan(middle * 1.2);
  // Dry again, and the same as before whatever the level is now.
  await until(async () => Math.abs((await ink(page)).much - rest) < 0.002);
  await shot(page, `ink-${mode}-resting`);
});

it('a vibration before a shock is in the everyday ink, and then the red one grows from the finger', async () => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'dark' });
  await linked(page);
  await pick(page, 'Electro');
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(() => w.messages.some((m) => m.type === 'hold'));
  w.warn();
  await until(async () => (await ink(page)).red < 0.2);
  await shot(page, 'ink-warning-vibrates');
  await until(async () => (await ink(page)).red > 0.3);
  await shot(page, 'ink-warning-shock');
  // Let go, there was no shock: what dries is not red.
  await touch.up(1);
  await until(async () => (await ink(page)).red > 0.5);
});

it('without motion Shock is still torn while it is held', async () => {
  w.seed();
  const page = await open({ ...PHONE, colorScheme: 'dark', reducedMotion: 'reduce' });
  await linked(page);
  await pick(page, 'Electro');
  /** Of the bands of the print, how many are not where they are at rest: the first inked pixel of each says so. */
  const edges = () =>
    page.locator('.touch canvas').evaluate((c) => {
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      return Array.from({ length: 20 }, (_, i) => {
        const y = 90 + i * 22;
        for (let x = 0; x < c.width; x++) if (data[4 * (x + y * c.width) + 3] > 90) return x;
        return c.width;
      });
    });
  const { touch, at } = await holding(page);
  const { height } = await page.locator('.touch').boundingBox();
  await touch.move(1, { x: at.x, y: at.y - height * 0.8 });
  await page.waitForTimeout(400);
  const held = await edges();
  await page.waitForTimeout(200);
  expect(await edges()).toEqual(held);
  const jumps = held.slice(1).filter((x, i) => Math.abs(x - held[i]) > 14).length;
  expect(jumps).toBeGreaterThan(5);
  await shot(page, 'ink-shock-still');
  await touch.up(1);
});
