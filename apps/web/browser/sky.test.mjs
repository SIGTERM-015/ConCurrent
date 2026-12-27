import { expect, it } from 'vitest';
import { centre, DESKTOP, fingers, linked, open, PHONE, shot, w } from './harness.mjs';

const sky = (page) => page.evaluate(() => document.documentElement.dataset.sky);
const icon = (page) => page.locator('link[rel="icon"]').getAttribute('href');
const choice = (page) => page.getByRole('group', { name: 'Cielo' });
async function pull(page, by) {
  const touch = await fingers(page);
  const { x, y } = await centre(page.locator('.moon'));
  await touch.down(1, { x, y });
  for (const part of [0.3, 0.6, 1]) await touch.move(1, { x, y: y + by * part });
  return touch;
}

it('finds the aurora behind the clouds, and then lets choose', async () => {
  w.nightly = true;
  w.seed();
  const page = await open();
  await linked(page);
  expect(await sky(page)).toBe('dusk');
  await shot(page, 'cielo-atardecer');
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  expect(await choice(page).count()).toBe(0);
  await page.getByRole('button', { name: 'Cerrar', exact: true }).tap();

  const half = await pull(page, 25);
  await half.up(1);
  expect(await sky(page)).toBe('dusk');
  await page.waitForTimeout(600);

  const whole = await pull(page, 60);
  await shot(page, 'cielo-luna-puesta');
  await whole.up(1);
  await page.getByText('Has encontrado la aurora.').waitFor();
  expect([await sky(page), await icon(page)]).toEqual(['aurora', '/nightly/aurora/icon.svg']);
  await page.waitForTimeout(1000);
  await shot(page, 'cielo-aurora');

  await page.reload();
  await linked(page);
  expect(await sky(page)).toBe('aurora');

  // The same again brings the first one back, and once more the second. Only the first time is news.
  const back = await pull(page, 60);
  await shot(page, 'cielo-aurora-vuelve');
  await back.up(1);
  expect([await sky(page), await icon(page)]).toEqual(['dusk', '/nightly/icon.svg']);
  await page.waitForTimeout(1000);
  await shot(page, 'cielo-atardecer-otra-vez');
  await (await pull(page, 60)).up(1);
  expect(await sky(page)).toBe('aurora');
  expect(await page.getByText('Has encontrado la aurora.').count()).toBe(0);
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await shot(page, 'cielo-cuenta');
  await choice(page).getByRole('button', { name: 'Atardecer' }).tap();
  expect([await sky(page), await icon(page)]).toEqual(['dusk', '/nightly/icon.svg']);
  // Both stay to choose from.
  await page.reload();
  await linked(page);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  expect(await choice(page).getByRole('button', { pressed: true }).innerText()).toBe('Atardecer');
});

it('works with a mouse and in the dark', async () => {
  w.nightly = true;
  w.seed();
  const page = await open({ ...DESKTOP, colorScheme: 'dark' });
  await linked(page);
  await shot(page, 'cielo-atardecer-desktop');
  const { x, y } = await centre(page.locator('.moon'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => sky(page)).toBe('aurora');
  await page.waitForTimeout(1000);
  await shot(page, 'cielo-aurora-desktop');
});

it('asks the nightly app for the icon', async () => {
  w.nightly = true;
  w.seed();
  const page = await open(PHONE, { path: '/?android=0&app=nightly&version=0.1.0-nightly.1&revision=0' });
  await linked(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  const asked = new Promise((done) => cdp.on('Page.frameRequestedNavigation', ({ url }) => done(url)));
  await (await pull(page, 60)).up(1);
  expect(await asked).toBe('intent://icon/aurora#Intent;scheme=concurrent;package=app.concurrent.android.nightly;end');
});

it('is not in a stable version', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  expect([await sky(page), await page.locator('.sky').count(), await icon(page)]).toEqual([undefined, 0, '/icon.svg']);
});
