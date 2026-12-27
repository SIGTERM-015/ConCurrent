import { expect, it } from 'vitest';
import { PHONE, w, open, shot } from './harness.mjs';

const path = '/?widget=7&state=nonce-of-the-widget';
const short = { ...PHONE, viewport: { width: 360, height: 568 } };
const back = (page) => page.getByRole('link', { name: 'Volver a la pantalla de inicio' });
const keys = () => w.hits('POST', /\/keys$/).map((r) => r.body);

for (const [size, options] of [['phone', PHONE], ['short', short]]) {
  it(`chooses what the button of an Android widget sends (${size})`, async () => {
    w.seed();
    const page = await open(options, { path });
    await page.getByRole('button', { name: 'Electro', exact: true }).click();
    await page.getByLabel('Intensidad').fill('45');
    await page.getByLabel('Duración').fill('2500');
    await shot(page, `widget-${size}`);
    const send = page.getByRole('button', { name: 'Guardar widget' });
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    await send.click();
    await back(page).waitFor();
    await shot(page, `widget-listo-${size}`);
    expect(keys()).toEqual([{ name: 'Widget · hasta 100 %', shot: { mode: 'shock', intensity: 100, durationMs: 2500, otherModes: ['vibrate', 'sound'] } }]);
    expect(await back(page).getAttribute('href')).toMatch(/^intent:\/\/widget#Intent;.*S\.mode=shock;S\.modes=shock%2Cvibrate%2Csound;i\.intensity=45;i\.max=100;i\.durationMs=2500;end$/);
    expect(w.hits('POST', /commands$/)).toEqual([]);
  });
}

it('offers what the grant allows on a device of somebody else, and says when there is no device', async () => {
  const { space, device } = w.seed();
  const grant = { view: true, vibrate: false, sound: true, shock: false, maxIntensity: 12, maxDuration: 2, cooldown: 0, games: false, webhooks: false };
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: grant } });
  const vera = await open(PHONE, { user: 'vera', path });
  await vera.getByText('12 %', { exact: true }).waitFor();
  expect(await vera.locator('.mode-pill').allInnerTexts()).toEqual(['Sonido']);
  expect(await vera.getByLabel('Duración').getAttribute('max')).toBe('2000');
  const nobody = await open(PHONE, { user: 'leo', path });
  await nobody.getByText('No tienes ningún aparato.').waitFor();
});

it('makes the address of a button for an iPhone, and takes it back', async () => {
  w.seed();
  const page = await open({ ...PHONE, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: 'Botón para el iPhone' }).click();
  await page.getByRole('button', { name: 'Electro', exact: true }).click();
  await page.getByRole('button', { name: 'Crear botón' }).click();
  expect(await page.getByLabel('Dirección del botón').inputValue()).toMatch(new RegExp(`^${w.origin}/b/ck_[\\w-]{43}$`));
  await shot(page, 'iphone-boton-phone');
  expect(keys()).toEqual([{ name: 'iPhone · Electro 20 % · 1 s', shot: { mode: 'shock', intensity: 20, durationMs: 1000 } }]);
  expect(w.hits('POST', /commands$/)).toEqual([]);
  // Whoever has the device sees them in Access, whatever phone they are on, and those of other people too.
  w.members.push({ spaceId: w.spaces[0].id, userId: 'vera', name: 'Vera', grants: {} });
  w.keys.push({ ...w.keys[0], id: 'hers', userId: 'vera', name: 'Widget · hasta 12 %' });
  const android = await open(PHONE);
  await android.getByRole('button', { name: 'Acceso' }).click();
  await android.getByRole('heading', { name: 'Personas' }).waitFor();
  expect(await android.getByRole('heading', { name: /Botones y widgets|API/ }).count()).toBe(0);
  await shot(android, 'acceso-phone');
  await android.getByText('Avanzado').click();
  await android.getByText('De Vera', { exact: true }).scrollIntoViewIfNeeded();
  await shot(android, 'botones-phone');
  await android.getByRole('button', { name: 'Quitar iPhone · Electro 20 % · 1 s' }).click();
  await android.getByText('iPhone · Electro 20 % · 1 s').waitFor({ state: 'detached' });
  await android.getByRole('button', { name: 'Quitar Widget · hasta 12 %' }).click();
  await android.getByRole('heading', { name: 'Botones y widgets' }).waitFor({ state: 'detached' });
  expect(w.keys).toEqual([]);
});
