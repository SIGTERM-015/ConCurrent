// The screens of one device: who uses it, its connections and its name.
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, linked, open, shot, until, w, choose, lent, fits } from './harness.mjs';

const GRANT = lent({ maxDuration: 12 });
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
const link = (page, name) => page.getByRole('link', { name, exact: true });

for (const [size, options] of [['phone', PHONE], ['dark', { ...PHONE, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['desktop', DESKTOP]])
  it(`one device has its people, its connection and its name (${size})`, async () => {
    const { space, device } = w.seed({ online: true, usb: true });
    w.keyOf(device.id);
    w.lend(space, 'vera', { [device.id]: GRANT });
    w.lend(space, 'leo');
    w.lend(space, 'max', { [device.id]: { ...GRANT, paused: true } });
    w.lend(space, 'eva', { [device.id]: { ...GRANT, vibrate: false } });
    const page = await open(options, { path: '/#/devices' });
    await page.getByRole('link', { name: 'Collar USB · Wi-Fi' }).click();
    await heading(page, 'Collar');
    await page.getByText('Vera, Max (en pausa), Eva', { exact: true }).waitFor();
    expect(await page.locator('.row strong').allInnerTexts()).toEqual(['Personas', 'Vibrar antes de Electro', 'Conexión']);
    await page.getByRole('button', { name: 'Eliminar' }).waitFor();
    await shot(page, `device-${size}`);
    await fits(page);
    await page.getByRole('link', { name: /^Conexión/ }).click();
    await heading(page, 'Conexión');
    await page.getByText('Pixel 9').waitFor();
    await shot(page, `connection-${size}`);
    await fits(page);
    await page.getByRole('link', { name: 'Collar' }).click();
    await page.getByRole('link', { name: /^Conexión/ }).click();
    await heading(page, 'Conexión');
    // The back button of the phone goes the same way.
    await page.goBack();
    await heading(page, 'Collar');
    await page.getByRole('link', { name: /^Personas/ }).click();
    await heading(page, 'Acceso');
  });

it('changes the name', async () => {
  w.seed();
  const page = await open(PHONE, { path: `/#/devices/${w.devices[0].id}` });
  await page.getByRole('link', { name: 'Cambiar el nombre' }).click();
  const name = page.getByRole('textbox', { name: 'Nombre' });
  expect(await name.inputValue()).toBe('Collar');
  await name.fill('  Tobillo ');
  await shot(page, 'name-phone');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await heading(page, 'Tobillo');
  expect(w.hits('PATCH', /devices/).map((r) => r.body)).toEqual([{ name: 'Tobillo' }]);
});

it('chooses here the way that Control uses', async () => {
  const { device } = w.seed({ online: true, usb: true });
  w.keyOf(device.id);
  const page = await open(PHONE, { path: `/#/devices/${device.id}/connection` });
  await choose(page.getByLabel('Preferida'), 'Wi-Fi');
  await page.getByRole('switch', { name: 'Cambiar si falla' }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('concurrent-ways')))).toEqual({ [device.id]: { way: 'wifi', failover: false } });
  await page.goto(w.origin + '/#/');
  await linked(page);
  await page.locator('.name button').click();
  expect(await page.getByRole('radio', { name: 'Wi-Fi' }).isChecked()).toBe(true);
  expect(await page.getByRole('checkbox', { name: 'Cambiar si falla' }).isChecked()).toBe(false);
});

it('deletes a device after asking, and an address that is not there any more shows the list', async () => {
  const { device } = w.seed();
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' });
  const page = await open(PHONE, { path: '/#/devices/cuff' });
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await page.getByText('Quien hayas invitado pierde el acceso.').waitFor();
  expect(w.devices).toHaveLength(2);
  await shot(page, 'delete-phone');
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).click();
  await heading(page, 'Aparatos');
  await until(() => w.devices.length === 1);
  for (const gone of ['cuff', 'cuff/connection', 'cuff/connection/add/usb', 'band/nobody']) {
    await page.goto(`${w.origin}/#/devices/${gone}`);
    await heading(page, 'Aparatos');
  }
  await link(page, 'Añadir').waitFor();
});
