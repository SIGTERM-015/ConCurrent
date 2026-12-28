import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, holding } from './harness.mjs';

const GRANT = { view: true, vibrate: true, sound: false, shock: true, maxIntensity: 55, maxDuration: 12, cooldown: 0, games: false, webhooks: false };
const NAME = 'Vibrar antes';
const vera = (space, device, grant = GRANT) => w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: grant } });
const fits = (page) => page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]);
/** The row with the list, what it says, and the list itself, which covers it. */
const said = (page) => row(page).locator('.text, .picked').allInnerTexts();
const row = (page) => page.locator('.choice', { hasText: NAME });
const list = (page) => page.getByLabel(NAME);

it('the owner requires it from everyone, from one person more often, or leaves it up to them', async () => {
  const { space, device } = w.seed();
  vera(space, device);
  const page = await open(PHONE, { path: '/#/acceso' });
  await row(page).locator('small', { hasText: /^Opcional$/ }).waitFor();
  await shot(page, 'aviso-acceso-no-phone');
  expect(await list(page).locator('option').allInnerTexts()).toEqual([
    'Opcional',
    'Antes de cada descarga',
    ...['minuto', '5 min', '10 min', '30 min', 'hora'].map((time) => `Antes de la primera descarga cada ${time}`),
  ]);
  await list(page).selectOption('Antes de la primera descarga cada 10 min');
  await until(() => w.devices[0].warn === 600);
  await row(page).getByText('Obligatorio para todos menos tú: antes de la primera descarga cada 10 min').waitFor();
  await shot(page, 'aviso-acceso-phone');

  await page.getByRole('button', { name: /^Vera/ }).tap();
  const sheet = page.locator('dialog');
  await row(sheet).getByText('Como todos', { exact: true }).waitFor();
  expect(await row(sheet).locator('.picked').innerText()).toBe('De la primera cada 10 min');
  await shot(page, 'aviso-persona-todos-phone');
  expect(await list(sheet).locator('option').allInnerTexts()).toEqual(['Como todos: antes de la primera descarga cada 10 min', 'Antes de cada descarga', 'Antes de la primera descarga cada minuto', 'Antes de la primera descarga cada 5 min']);
  await list(sheet).selectOption('Antes de cada descarga');
  await row(sheet).getByText('Obligatorio', { exact: true }).waitFor();
  await shot(page, 'aviso-persona-phone');
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByText('Permiso guardado').waitFor();
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual({ ...GRANT, warn: 0 });

  await list(page).selectOption('Opcional');
  await until(() => w.devices[0].warn === null);
  await row(page).getByText('Obligatorio para Vera').waitFor();
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['desktop', DESKTOP]])
  it(`whoever sends can choose it for a shock, and this phone remembers it (${size})`, async () => {
    w.seed();
    const page = await open(options);
    await linked(page);
    expect(await row(page).count()).toBe(0);
    await page.getByRole('button', { name: 'Electro' }).click();
    const says = () => row(page).locator('.picked').innerText();
    expect(await says()).toBe('No');
    await shot(page, `aviso-control-no-${size}`);
    await list(page).selectOption('Antes de la primera descarga cada 30 min');
    expect(await says()).toBe('De la primera cada 30 min');
    expect(Math.max(...(await fits(page)))).toBeLessThanOrEqual(0);
    await shot(page, `aviso-control-${size}`);
    await list(page).selectOption('Antes de cada descarga');
    await page.reload();
    await linked(page);
    await page.getByRole('button', { name: 'Electro' }).click();
    expect(await says()).toBe('De cada descarga');
    if (!options.hasTouch) return;
    const print = () => page.locator('.touch').boundingBox();
    const { touch } = await holding(page);
    expect(holds()[0]).toMatchObject({ mode: 'shock', level: 20, warn: 0 });
    const before = await print();
    w.warn();
    // How to have no shock is in sight above the finger, also where the caption does not fit.
    await page.locator('.read-state', { hasText: 'Suelta y no hay descarga' }).waitFor();
    expect(await page.locator('.number').isVisible()).toBe(false);
    expect(await print()).toEqual(before);
    await shot(page, `aviso-vibrando-${size}`);
    await touch.up(1);
    await page.locator('.number').waitFor();
  });

it('someone who has to do it sees who requires it, and can only do it more often', async () => {
  const { space, device } = w.seed();
  vera(space, device, { ...GRANT, warn: 600 });
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await page.getByRole('button', { name: 'Electro' }).tap();
  await row(page).getByText('Lo exige Ada').waitFor();
  expect(await row(page).locator('.picked').innerText()).toBe('De la primera cada 10 min');
  await shot(page, 'aviso-pedido-phone');
  expect(await list(page).locator('option').allInnerTexts()).toEqual(['Antes de la primera descarga cada 10 min, como exige Ada', 'Antes de cada descarga', 'Antes de la primera descarga cada minuto', 'Antes de la primera descarga cada 5 min']);
  await list(page).selectOption('Antes de la primera descarga cada 5 min');
  expect(await said(page)).toEqual(['Vibrar antes', 'De la primera cada 5 min']);

  // Before every shock there is nothing left to choose.
  w.members.find((m) => m.userId === 'vera').grants[device.id] = { ...GRANT, warn: 0 };
  w.push({ type: 'access' });
  await until(async () => (await row(page).count()) === 0 || (await list(page).count()) === 0);
  if (!(await row(page).count())) await page.getByRole('button', { name: 'Electro' }).tap();
  await row(page).getByText('Lo exige Ada').waitFor();
  expect(await row(page).locator('.picked').innerText()).toBe('De cada descarga');
  expect(await list(page).count()).toBe(0);
  await shot(page, 'aviso-pedido-siempre-phone');
});

it('a widget keeps it for its shocks', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/?widget=7&state=nonce-of-the-widget' });
  await row(page).getByText('Solo con Electro').waitFor();
  await list(page).selectOption('Antes de cada descarga');
  await shot(page, 'aviso-widget-phone');
  await page.getByRole('button', { name: 'Electro' }).tap();
  expect(await said(page)).toEqual(['Vibrar antes', 'De cada descarga']);
  await shot(page, 'aviso-widget-electro-phone');
  await page.getByRole('button', { name: 'Vibración' }).tap();
  await page.getByRole('button', { name: 'Guardar widget' }).click();
  await page.getByRole('link', { name: 'Volver a la pantalla de inicio' }).waitFor();
  expect(w.hits('POST', /\/keys$/)[0].body.shot).toEqual({ mode: 'vibrate', intensity: 100, durationMs: 1000, otherModes: ['sound', 'shock'], warn: 0 });
});

it('the demo does it too, in a hold and in a tap', async () => {
  const page = await open(PHONE, { user: null, path: '/?demo' });
  await page.locator('.device select').selectOption({ label: 'Collar (tuyo)' });
  await page.getByRole('button', { name: 'Electro' }).tap();
  await list(page).selectOption('Antes de cada descarga');
  await page.getByRole('button', { name: 'Toque', exact: true }).tap();
  const state = (text) => page.locator('.read-state', { hasText: text }).waitFor();
  const from = Date.now();
  await page.locator('.touch').tap();
  await state('Toca otra vez y no hay descarga');
  await page.waitForTimeout(250);
  await shot(page, 'aviso-demo-vibra-phone');
  await state('Enviando');
  expect(Date.now() - from).toBeGreaterThan(950);
  await state('Parado');
  expect(Date.now() - from).toBeGreaterThan(1900);
});
