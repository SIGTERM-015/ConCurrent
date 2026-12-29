import { expect, it } from 'vitest';
import { PHONE, w, open, shot, knob, lent, modesOf, pick, spare } from './harness.mjs';

const path = '/?widget=7&state=nonce-of-the-widget';
const short = { ...PHONE, viewport: { width: 360, height: 568 } };
const back = (page) => page.getByRole('link', { name: 'Volver a la pantalla de inicio' });
const keys = () => w.hits('POST', /\/keys$/).map((r) => r.body);

for (const [size, options] of [['phone', PHONE], ['short', short]]) {
  it(`chooses what the button of an Android widget sends (${size})`, async () => {
    w.seed();
    const page = await open(options, { path });
    await pick(page, 'Electro');
    await knob(page, 'Intensidad').fill('45');
    await knob(page, 'Duración').fill('2500');
    await shot(page, `widget-${size}`);
    const send = page.getByRole('button', { name: 'Guardar widget' });
    expect((await spare(page))[1]).toBeLessThanOrEqual(0);
    await send.click();
    await back(page).waitFor();
    await shot(page, `widget-ready-${size}`);
    expect(keys()).toEqual([{ name: 'Widget · hasta 100 %', shot: { mode: 'shock', intensity: 100, durationMs: 2500, otherModes: ['vibrate', 'sound'] } }]);
    expect(await back(page).getAttribute('href')).toMatch(/^intent:\/\/widget#Intent;.*S\.mode=shock;S\.modes=shock%2Cvibrate%2Csound;i\.intensity=45;i\.max=100;i\.durationMs=2500;end$/);
    expect(w.hits('POST', /commands$/)).toEqual([]);
  });
}

it('offers what the grant allows on a device of somebody else, and says when there is no device', async () => {
  const { space, device } = w.seed();
  const grant = lent({ vibrate: false, sound: true, maxIntensity: 12, maxDuration: 2 });
  w.lend(space, 'vera', { [device.id]: grant });
  const vera = await open(PHONE, { user: 'vera', path });
  await vera.getByText('12 %', { exact: true }).waitFor();
  expect(await modesOf(vera)).toEqual(['Sonido']);
  expect(await knob(vera, 'Duración').getAttribute('max')).toBe('2000');
  const nobody = await open(PHONE, { user: 'leo', path });
  await nobody.getByText('No tienes ningún aparato.').waitFor();
});

it('makes the address of a button for an iPhone, and takes it back', async () => {
  w.seed();
  const page = await open({ ...PHONE, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: 'Botón para el iPhone' }).click();
  await pick(page, 'Electro');
  await page.getByRole('button', { name: 'Crear botón' }).click();
  expect(await page.getByLabel('Dirección del botón').inputValue()).toMatch(new RegExp(`^${w.origin}/b/ck_[\\w-]{43}$`));
  await shot(page, 'iphone-button-phone');
  expect(keys()).toEqual([{ name: 'iPhone · Electro 20 % · 1 s', shot: { mode: 'shock', intensity: 20, durationMs: 1000 } }]);
  expect(w.hits('POST', /commands$/)).toEqual([]);
  // The owner of the device sees them in Access, whatever phone they are on, and those of other people too.
  w.lend(w.spaces[0], 'vera');
  w.keys.push({ ...w.keys[0], id: 'hers', userId: 'vera', name: 'Widget · hasta 12 %' });
  const android = await open(PHONE);
  await android.getByRole('button', { name: 'Acceso' }).click();
  await android.getByRole('link', { name: /^Vera/ }).waitFor();
  expect(await android.getByRole('heading', { name: /Botones y widgets|API/ }).count()).toBe(0);
  await android.getByRole('button', { name: 'Integraciones 2' }).waitFor();
  await shot(android, 'access-phone');
  await android.getByRole('button', { name: 'Integraciones 2' }).click();
  await android.getByText('De Vera', { exact: true }).scrollIntoViewIfNeeded();
  await shot(android, 'buttons-phone');
  await android.getByRole('button', { name: 'Quitar iPhone · Electro 20 % · 1 s' }).click();
  await android.getByText('iPhone · Electro 20 % · 1 s').waitFor({ state: 'detached' });
  await android.getByRole('button', { name: 'Quitar Widget · hasta 12 %' }).click();
  await android.getByRole('heading', { name: 'Botones y widgets' }).waitFor({ state: 'detached' });
  expect(w.keys).toEqual([]);
});
