import { expect, it } from 'vitest';
import { PHONE, DESKTOP, w, open, shot, linked, until, last, centre, holding } from './harness.mjs';

it('Parar works with a second finger while the first one holds', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  await touch.down(2, await centre(page.locator('.top .stop')));
  await until(() => w.hits('POST', /stop$/).length === 1);
  await page.waitForTimeout(900);
  expect(last()).toBe('release');
  await touch.up(2);
  await touch.up(1);
  await page.waitForTimeout(200);
  expect(w.hits('POST', /stop$/)).toHaveLength(1);
});

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]])
  it(`Parar works on the first touch over a sheet and inside a game, in its usual place (${size})`, async () => {
    w.seed();
    const page = await open(options, { path: '/#/juegos' });
    await page.locator('.top .stop').waitFor();
    const header = await page.locator('.top .stop').boundingBox();
    await page.getByRole('button', { name: /^Ruleta rusa/ }).click();
    const inside = page.locator('dialog .stop');
    await inside.waitFor();
    const box = await inside.boundingBox();
    expect(Math.abs(box.x - header.x)).toBeLessThan(2);
    expect(Math.abs(box.y - header.y)).toBeLessThan(2);
    await shot(page, `ruleta-con-parar-${size}`);
    if (size === 'phone') await inside.tap();
    else await inside.click();
    await until(() => w.hits('POST', /stop$/).length === 1);
    expect(await page.locator('dialog[open]').count()).toBe(1);
  });

it('closing a game stops what it fired', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/juegos' });
  await page.evaluate(() => (Math.random = () => 0));
  await page.getByRole('button', { name: /^Ruleta rusa/ }).click();
  await page.getByRole('button', { name: 'Empezar' }).click();
  await page.getByRole('button', { name: /Probar recámara 1/ }).click();
  await until(() => w.hits('POST', /commands$/).length === 1);
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await until(() => w.hits('POST', /stop$/).length === 1);
});

it('says honestly when a stop was not confirmed, until one is', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  w.stopRefused = 'PiShock did not answer';
  await page.locator('.top .stop').tap();
  await page.getByText('No he podido confirmar la parada.').first().waitFor();
  await page.getByText('PiShock no responde.').waitFor();
  await shot(page, 'parada-sin-confirmar-phone');
  w.stopRefused = null;
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  await page.getByRole('button', { name: 'Parado' }).waitFor();
  expect(await page.locator('.stop-failed').count()).toBe(0);
});

it('labels a simulated device on every page and offers to link it', async () => {
  const { device } = w.seed({ linked: false });
  const page = await open();
  await page.getByRole('button', { name: 'Estado del enlace: Simulador' }).waitFor();
  await shot(page, 'simulador-phone');
  const [hold, nav] = [await page.locator('.hold').boundingBox(), await page.locator('.nav').boundingBox()];
  expect(hold.y + hold.height).toBeLessThan(nav.y);
  for (const p of ['Gente', 'Juegos', 'Conexiones', 'Widgets', 'Control']) {
    await page.locator('.nav button', { hasText: p }).tap();
    await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
  }
  await page.locator('.strip button').tap();
  await page.getByText(`Vincular ${device.name}`).waitFor();
  await page.getByLabel('Usuario').waitFor();
});

it('asks before unlinking, and again when the device did not confirm its stop', async () => {
  w.seed();
  w.stopRefused = 'PiShock did not answer';
  const page = await open(DESKTOP, { path: '/#/conexiones' });
  await page.getByRole('button', { name: 'Desvincular Collar' }).click();
  expect(w.hits('DELETE', /link$/)).toHaveLength(0);
  await page.getByRole('button', { name: 'Desvincular', exact: true }).click();
  await page.getByText('El aparato no ha confirmado que haya parado.').waitFor();
  await shot(page, 'desvincular-sin-confirmar-desktop');
  await page.getByRole('button', { name: 'Seguir de todas formas' }).click();
  await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
  expect(w.hits('DELETE', /link$/).map((r) => r.url.split('?')[1])).toEqual([undefined, 'force=true']);
});

for (const [width, height] of [[390, 844], [390, 664], [360, 640], [320, 568]])
  it(`keeps the whole control above the navigation, also with the simulator strip (${width}x${height})`, async () => {
    w.seed({ linked: false });
    const page = await open({ ...PHONE, viewport: { width, height } });
    await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
    const [hold, nav, print] = await Promise.all(['.hold', '.nav', '.touch'].map((s) => page.locator(s).boundingBox()));
    await shot(page, `simulador-${width}x${height}`);
    expect(hold.y + hold.height).toBeLessThanOrEqual(nav.y);
    expect(print.height).toBeGreaterThan(130);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
