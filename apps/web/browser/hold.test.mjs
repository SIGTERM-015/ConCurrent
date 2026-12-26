import { expect, it } from 'vitest';
import { w, open, shot, linked, until, holds, last, number, fingers, centre, holding } from './harness.mjs';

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
  for (let i = 0; i < 15; i++) await page.getByRole('button', { name: 'Subir un nivel' }).tap();
  expect(await number(page)).toContain('35');
  await page.getByRole('button', { name: 'Electro' }).tap();
  await shot(page, 'electro-confirmar-phone');
  const touch = await fingers(page);
  const arm = await centre(page.locator('.arm'));
  await touch.down(1, arm);
  await page.waitForTimeout(300);
  await touch.up(1);
  await page.waitForTimeout(900);
  expect(await page.locator('.arm').count()).toBe(1);
  await touch.down(1, arm);
  await page.locator('.arm').waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  expect(holds()).toEqual([]);
  await touch.up(1);
  expect(await number(page)).toContain('20');
  await shot(page, 'electro-phone');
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
  await page.getByText('Se ha cortado el enlace').waitFor();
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
