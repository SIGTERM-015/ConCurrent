import { expect, it } from 'vitest';
import { PHONE, DESKTOP, w, open, shot, linked, until, last, holding } from './harness.mjs';

it('has no stop button while everything goes well', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  expect(await page.getByRole('button', { name: /parar/i }).count()).toBe(0);
  await touch.up(1);
  await until(() => last() === 'release');
  await page.waitForTimeout(300);
  expect(await page.getByRole('button', { name: /parar/i }).count()).toBe(0);
});

it('offers to stop again when the link and the stop both failed', async () => {
  w.seed();
  const page = await open();
  await linked(page);
  await page.context().route('**/stop', (r) => r.abort());
  const { touch } = await holding(page);
  w.drop();
  await page.getByText('No he podido confirmar la parada.').waitFor();
  await touch.up(1);
});

it('closing a game stops what it fired', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/' });
  await linked(page);
  await page.evaluate(() => (Math.random = () => 0));
  await page.getByRole('button', { name: 'Juegos' }).click();
  await page.getByRole('button', { name: /^Ruleta rusa/ }).click();
  await page.getByRole('button', { name: 'Empezar' }).click();
  await page.getByRole('button', { name: /Probar recámara 1/ }).click();
  await until(() => w.hits('POST', /commands$/).length === 1);
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await until(() => w.hits('POST', /stop$/).length === 1);
});

it('says that a stop was not confirmed, also over a sheet, until one is', async () => {
  const { device } = w.seed();
  const page = await open();
  await linked(page);
  w.stopRefused = 'PiShock did not answer';
  w.push({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 20, lastAckAt: Date.now(), stopUnconfirmed: true });
  const again = page.getByRole('button', { name: 'Parar otra vez' });
  await again.tap();
  await page.getByText('PiShock no responde.').waitFor();
  await shot(page, 'parada-sin-confirmar-phone');
  const [hold, nav] = [await page.locator('.hold').boundingBox(), await page.locator('.nav').boundingBox()];
  expect(hold.y + hold.height).toBeLessThanOrEqual(nav.y);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.locator('dialog .stop-failed').waitFor();
  await shot(page, 'parada-sin-confirmar-hoja-phone');
  w.stopRefused = null;
  await page.locator('dialog').getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('dialog').getByText('Parado.').waitFor();
  await page.locator('.stop-failed').first().waitFor({ state: 'detached' });
  expect(w.hits('POST', /stop$/).map((r) => r.path.split('/')[4])).toEqual([device.id, device.id]);
});

it('labels a simulated device on every page and offers to link it', async () => {
  const { device } = w.seed({ linked: false });
  const page = await open();
  await page.locator('.link', { hasText: 'Simulador' }).waitFor();
  await shot(page, 'simulador-phone');
  const [hold, nav] = [await page.locator('.hold').boundingBox(), await page.locator('.nav').boundingBox()];
  expect(hold.y + hold.height).toBeLessThan(nav.y);
  for (const p of ['Acceso', 'Aparatos', 'Control']) {
    await page.locator('.nav button', { hasText: p }).tap();
    await page.locator('.strip', { hasText: 'Simulador.' }).waitFor();
  }
  await page.locator('.strip button').tap();
  await page.getByText(`Conectar ${device.name}`).waitFor();
  await page.getByLabel('Usuario').waitFor();
});

it('asks before unlinking, and again when the device did not confirm its stop', async () => {
  w.seed();
  w.stopRefused = 'PiShock did not answer';
  const page = await open(DESKTOP, { path: '/#/aparatos' });
  await page.locator('.side .row', { hasText: 'Collar' }).first().click();
  await page.getByRole('button', { name: /^Desconectar/ }).click();
  expect(w.hits('DELETE', /link$/)).toHaveLength(0);
  await page.getByRole('button', { name: 'Desconectar', exact: true }).click();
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
