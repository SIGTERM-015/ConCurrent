import { expect, it } from 'vitest';
import { PHONE, w, open, shot, linked, until, holds, number, fingers, centre, knob } from './harness.mjs';

it('keeps the level at the left and the time at the right in every way of touching', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const names = async (side) => (await page.locator(`.dial.${side} small`).allInnerTexts()).join();
  const seen = {};
  for (const way of ['Deslizar', 'Anillos', 'Toque', 'Azar', 'Ritmo', 'Juegos']) {
    await page.getByRole('button', { name: way, exact: true }).tap();
    seen[way] = [await names('left'), await names('right')];
  }
  expect(seen).toEqual({
    Deslizar: ['Empieza en', ''],
    Anillos: ['', ''],
    Toque: ['Nivel', 'Dura'],
    Azar: ['Nivel', 'Hasta'],
    Ritmo: ['Nivel', 'Velocidad'],
    Juegos: ['Nivel', 'Dura'],
  });
});

it('dragging a number neither moves the page nor loads it again, moves it as the finger does and reaches both ends', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  // Headless Chromium has no pull to refresh. This is what turns it off.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe('none');
  expect(await page.locator('.dial.right').evaluate((e) => getComputedStyle(e).touchAction)).toBe('none');
  const time = page.locator('.dial.right');
  const value = () => time.locator('.knob').innerText();
  const touch = await fingers(page);
  const at = await centre(time.locator('.knob'));
  const drag = async (from, by) => {
    await touch.down(1, from);
    await touch.move(1, { x: from.x, y: from.y + by });
    await touch.up(1);
  };
  // Touching the rail far from the knob changes nothing.
  const rail = await time.locator('.rail').boundingBox();
  await touch.down(1, { x: at.x, y: rail.y + 5 });
  await touch.up(1);
  expect(await value()).toBe('1 s');
  // Up and back to where it began is no change.
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - 60 });
  await until(async () => (await value()) !== '1 s');
  await touch.move(1, at);
  await until(async () => (await value()) === '1 s');
  await touch.up(1);
  // One second is well above the bottom, and there is a way down from it.
  expect(rail.y + rail.height - at.y).toBeGreaterThan(rail.height * 0.2);
  await drag(at, 300);
  await until(async () => (await value()) === '0,3 s');
  await shot(page, 'toque-minimo');
  await drag(await centre(time.locator('.knob')), -500);
  await until(async () => (await value()) === '10 s');
  expect(await page.getByRole('button', { name: 'Subir: Duración' }).isDisabled()).toBe(true);
  expect(holds()).toEqual([]);
});

it('+ and − step once for a tap, and go on by themselves while they are held', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  const level = async () => Number.parseInt(await number(page));
  const plus = page.getByRole('button', { name: 'Subir: Nivel' });
  const minus = page.getByRole('button', { name: 'Bajar: Nivel' });
  await plus.tap();
  await page.waitForTimeout(600);
  expect(await level()).toBe(21);
  const touch = await fingers(page);
  await touch.down(1, await centre(plus));
  await page.waitForTimeout(250);
  expect(await level()).toBe(21);
  await until(async () => (await level()) >= 35);
  await touch.up(1);
  await page.waitForTimeout(100);
  const reached = await level();
  await page.waitForTimeout(500);
  expect(await level()).toBe(reached);
  // It stops at the end, and does not start again when there is room.
  await touch.down(1, await centre(minus));
  await until(async () => (await level()) === 0);
  await touch.up(1);
  await plus.tap();
  await page.waitForTimeout(600);
  expect(await level()).toBe(1);
  // The keyboard steps too.
  await plus.press('Enter');
  expect(await level()).toBe(2);
  expect(holds()).toEqual([]);
});

it('+ and − move the end of the range used last', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Azar' }).tap();
  const both = () => page.locator('.dial.left .knob').allInnerTexts();
  expect(await both()).toEqual(['40 %', '10 %']);
  await page.getByRole('button', { name: 'Subir: Nivel más alto' }).tap();
  expect(await both()).toEqual(['41 %', '10 %']);
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.dial.left .knob').nth(1)));
  await touch.up(1);
  await page.getByRole('button', { name: 'Subir: Nivel más bajo' }).tap();
  expect(await both()).toEqual(['41 %', '11 %']);
  // The arrows take the same steps, time included.
  await knob(page, 'Duración').press('ArrowDown');
  expect(await page.locator('.dial.right .knob').innerText()).toBe('0,9 s');
  await knob(page, 'Nivel más alto').press('ArrowUp');
  expect(await both()).toEqual(['42 %', '11 %']);
});

it('both ends of a range can be read and grabbed on a short phone, even on the same level', async () => {
  w.seed();
  const page = await open({ ...PHONE, viewport: { width: 360, height: 640 } });
  await linked(page);
  await page.getByRole('button', { name: 'Azar' }).tap();
  const knobs = page.locator('.dial.left .knob');
  const [plus, minus] = [page.locator('.dial.left .step').first(), page.locator('.dial.left .step').last()];
  const box = (locator) => locator.boundingBox();
  for (const [low, high] of [[30, 30], [1, 1], [100, 100], [10, 40]]) {
    // Each one pushes the other when it passes it.
    await knob(page, 'Nivel más bajo').fill(String(low));
    await knob(page, 'Nivel más alto').fill(String(high));
    expect(await knobs.allInnerTexts()).toEqual([`${high} %`, `${low} %`]);
    const [up, top, bottom, down] = [await box(plus), await box(knobs.first()), await box(knobs.last()), await box(minus)];
    expect(top.y).toBeGreaterThanOrEqual(up.y + up.height);
    expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height - 0.5);
    expect(down.y).toBeGreaterThanOrEqual(bottom.y + bottom.height);
    if (low === 30) await shot(page, 'rango-igual-bajo');
  }
  await shot(page, 'rango-bajo');
  const touch = await fingers(page);
  const at = await centre(knobs.last());
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y + 200 });
  await touch.up(1);
  await until(async () => (await knobs.allInnerTexts()).join() === '40 %,1 %');
});

it('the keyboard steps after a finger that slid off the button', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const plus = page.getByRole('button', { name: 'Subir: Nivel' });
  const box = await plus.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await until(async () => Number.parseInt(await number(page)) > 22);
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.up();
  const reached = Number.parseInt(await number(page));
  await plus.press('Enter');
  expect(Number.parseInt(await number(page))).toBe(reached + 1);
});
