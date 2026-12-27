import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, last, number, fingers, centre, holding } from './harness.mjs';

it('sends a few levels a second during a fast drag and lands where the finger is', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch, at } = await holding(page);
  const { height } = await page.locator('.touch').boundingBox();
  await touch.move(1, { x: at.x, y: at.y - 10 });
  await until(async () => (await number(page)).startsWith(String(20 + Math.round((10 / height) * 100))));
  const from = Date.now();
  for (let i = 0; i < 60; i++) {
    await touch.move(1, { x: at.x, y: at.y - 10 - i * 2 });
    await page.waitForTimeout(12);
  }
  const seconds = (Date.now() - from) / 1000;
  expect(holds().filter((m) => m.at >= from).length).toBeLessThanOrEqual(seconds * 10 + 2);
  await page.waitForTimeout(150);
  expect(holds().at(-1).level).toBe(Number.parseInt(await number(page)));
  await shot(page, 'control-en-contacto-phone');
  await touch.up(1);
  await until(() => last() === 'release');
});

it('Electro starts at the agreed level and sends exactly what it shows', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  for (let i = 0; i < 15; i++) await page.getByRole('button', { name: 'Subir el nivel' }).tap();
  expect(await number(page)).toContain('35');
  await page.getByRole('button', { name: 'Electro' }).tap();
  expect(await number(page)).toContain('20');
  await shot(page, 'electro-phone');
  const touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await until(() => holds().length > 0);
  await touch.up(1);
  expect(holds()[0]).toMatchObject({ level: 20, mode: 'shock' });
});

it('outlives its token, and comes back by itself without bringing the hold back', async () => {
  w.seed();
  w.tokenLife = 3;
  const page = await open();
  await linked(page);
  await page.waitForTimeout(5000);
  expect(w.messages.filter((m) => m.type === 'auth').length).toBeGreaterThanOrEqual(2);
  expect(w.requests.filter((r) => r.method === 'LIVE')).toHaveLength(1);
  const { touch } = await holding(page);
  w.drop();
  await until(() => w.requests.filter((r) => r.method === 'LIVE').length === 2);
  await linked(page);
  const count = holds().length;
  await page.waitForTimeout(900);
  expect(holds()).toHaveLength(count);
  await page.getByText('Se ha cortado la conexión').waitFor();
  await shot(page, 'enlace-recuperado-phone');
  await touch.up(1);
});

it('shows why the provider refused a hold', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  w.push({ type: 'error', error: 'send_failed', detail: 'PiShock hub needs V3 firmware (HTTP 406)' });
  await page.getByText('El hub necesita el firmware V3.').waitFor();
  expect(last()).toBe('release');
  await shot(page, 'motivo-del-proveedor-phone');
  await touch.up(1);
});

it('sends the ring under the finger, by touch and by sliding across', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Anillos' }).tap();
  const touch = await fingers(page);
  const at = await centre(page.locator('.touch'));
  const { height } = await page.locator('.touch').boundingBox();
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - height * 0.25 });
  await until(() => holds().at(-1)?.level === 50);
  await touch.move(1, { x: at.x, y: at.y - height * 0.45 });
  await until(() => holds().at(-1)?.level === 100);
  await touch.up(1);
  await until(() => last() === 'release');
  expect(holds()[0].level).toBe(20);
});

it('a tap sends its level for its time, and lets go by itself', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  await page.getByLabel('Duración').fill('800');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  const [first, end] = [holds()[0], w.messages.at(-1)];
  expect(new Set(holds().map((m) => m.level))).toEqual(new Set([20]));
  expect(end.at - first.at).toBeGreaterThan(700);
  expect(end.at - first.at).toBeLessThan(1100);
});

it('a draw stays inside its range', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Azar' }).tap();
  await page.getByLabel('Nivel más alto').fill('35');
  await page.getByLabel('Nivel más bajo').fill('30');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  expect(holds()[0].level).toBeGreaterThanOrEqual(30);
  expect(holds()[0].level).toBeLessThanOrEqual(35);
});

it('a rhythm goes on after the finger lifts, takes changes while it plays, and ends on the next tap', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Electro' }).tap();
  await page.getByRole('button', { name: 'Ritmo', exact: true }).tap();
  await page.getByRole('button', { name: 'Pulso' }).tap();
  await page.getByLabel('Nivel más alto').fill('60');
  await page.locator('.touch').tap();
  const levels = () => holds().map((m) => m.level).filter((l, i, all) => l !== all[i - 1]);
  await until(() => levels().length >= 3);
  expect(levels().slice(0, 3)).toEqual([60, 0, 60]);
  expect(holds().every((m) => m.mode === 'shock')).toBe(true);
  await page.getByLabel('Nivel más alto').fill('80');
  await until(() => levels().includes(80));
  await shot(page, 'ritmo-phone');
  await page.locator('.touch').tap();
  await until(() => last() === 'release');
  await page.waitForTimeout(700);
  expect(last()).toBe('release');
});

it('says how to raise the level, before and during the hold, and marks where it is', async () => {
  w.seed();
  for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['bajo', { ...PHONE, viewport: { width: 360, height: 640 } }]]) {
    const page = await open(options);
    await linked(page);
    await page.getByText('Mantén pulsado y desliza').waitFor();
    await page.getByText('Arriba sube, abajo baja.').waitFor();
    const knob = () => page.locator('.guide span').evaluate((el) => Number.parseFloat(getComputedStyle(el, '::after').bottom));
    const low = await knob();
    await shot(page, `guia-${size}`);
    if (size === 'desktop') continue;
    const { touch, at } = await holding(page);
    await touch.move(1, { x: at.x, y: at.y - 120 });
    await until(async () => (await knob()) > low + 20);
    await shot(page, `guia-${size}-pulsando`);
    await touch.up(1);
    for (const way of ['Anillos', 'Toque', 'Azar', 'Ritmo']) {
      await page.getByRole('button', { name: way, exact: true }).tap();
      await shot(page, `guia-${size}-${way.toLowerCase()}`);
    }
    expect(await page.locator('.guide').count()).toBe(0);
  }
});

it('dragging beside the time neither moves the page nor loads it again, and its knob takes the finger', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.getByRole('button', { name: 'Toque' }).tap();
  // Headless Chromium has no pull to refresh. This is what turns it off.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe('none');
  expect(await page.locator('.dial.right').evaluate((e) => getComputedStyle(e).touchAction)).toBe('none');
  const range = page.locator('.dial.right input');
  const before = Number(await range.inputValue());
  const { x, y, width, height } = await range.boundingBox();
  const { min, max } = await range.evaluate((e) => ({ min: Number(e.min), max: Number(e.max) }));
  const at = { x: x + width / 2 - 18, y: y + height - 13 - ((before - min) / (max - min)) * (height - 26) };
  const touch = await fingers(page);
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - 80 });
  await touch.up(1);
  expect(Number(await range.inputValue())).toBeGreaterThan(before);
  await page.waitForTimeout(150);
  await shot(page, 'toque-bola');
});
