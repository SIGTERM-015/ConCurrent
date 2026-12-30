// USB and Wi-Fi to one device, and who controls choosing between them.
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, centre, fingers, holding, holds, linked, open, shot, stamp, until, w, lent, spare } from './harness.mjs';

const GRANT = lent({ sound: true, maxDuration: 5, games: true });
const name = (page) => page.locator('.name button');
/** Opens the way from the name. With several devices it is one step in. */
const via = async (page) => {
  await name(page).click();
  const row = page.getByRole('button', { name: /^Conexión/ });
  if (w.devices.length > 1) await row.click();
  await page.getByRole('heading', { name: 'Conexión' }).waitFor();
};
const done = (page) => page.getByRole('button', { name: 'Listo' }).click();
/** The way in the sheet of the name, which is the only place that says it. */
const says = async (page, way) => {
  await name(page).click();
  await page.getByRole('button', { name: `Conexión ${way}`, exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
};
const pick = async (page, way) => {
  await via(page);
  await page.getByRole('radio', { name: way }).check();
  await done(page);
};
/** Another device of the same person, with both ways too. */
function another(device, change) {
  const cuff = { ...device, id: 'cuff', name: 'Banda', ...change };
  w.devices.push(cuff);
  w.keyOf('cuff', { id: 'k2' });
  w.connections[0].deviceIds.push('cuff');
  return cuff;
}
/** The device has both ways. */
function both(change) {
  const seeded = w.seed({ online: true, usb: true, ...change });
  w.keyOf(seeded.device.id);
  return seeded;
}
const routes = () => holds().map(({ way, failover }) => ({ way, failover }));
async function press(page) {
  const { touch } = await holding(page);
  await page.waitForTimeout(500);
  return touch;
}

for (const [size, options] of [['phone', PHONE], ['dark', { ...PHONE, colorScheme: 'dark' }], ['desktop', DESKTOP], ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`lets whoever controls choose, from the name (${size})`, async () => {
    both();
    const page = await open(options);
    await linked(page);
    // The way is only in the sheet.
    expect(await page.getByText(/USB|Wi-Fi|Conexión/).count()).toBe(0);
    expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, innerWidth < 800 ? document.documentElement.scrollHeight - innerHeight : 0])).toEqual([0, 0]);
    await shot(page, `ways-control-${size}`);
    await via(page);
    await page.waitForTimeout(150);
    await shot(page, `ways-choose-${size}`);
    // With one device it is all there is, so there is nothing to go back to.
    expect(await page.locator('dialog .back').count()).toBe(0);
    expect(await page.getByRole('radio', { name: 'Automática' }).isChecked()).toBe(true);
    expect(await page.getByRole('checkbox', { name: 'Cambiar si falla' }).isChecked()).toBe(true);
    await page.getByRole('radio', { name: 'Wi-Fi' }).check();
    await page.getByRole('checkbox', { name: 'Cambiar si falla' }).uncheck();
    await done(page);
    await page.locator('.touch').focus();
    await page.keyboard.down(' ');
    await until(() => holds().length > 1);
    await until(() => [...w.outputs.values()][0]?.way === 'wifi');
    await page.keyboard.up(' ');
    for (const route of routes()) expect(route).toEqual({ way: 'wifi', failover: false });
  });

it('sends nothing about it until somebody chooses, and remembers the choice for each device in this browser', async () => {
  const { device } = both();
  another(device);
  const page = await open();
  await linked(page);
  await (await press(page)).up(1);
  for (const route of routes()) expect(route).toEqual({ way: undefined, failover: undefined });
  await pick(page, 'Wi-Fi');
  await shot(page, 'ways-several-phone');
  await page.reload();
  await linked(page);
  await says(page, 'Wi-Fi');
  await name(page).click();
  await page.getByRole('button', { name: 'Banda', exact: true }).click();
  await page.getByRole('heading', { name: 'Banda' }).waitFor();
  await says(page, 'USB');
});

it('fits the narrowest screen with several devices and a long name too', async () => {
  const { device } = both();
  another(device, { name: 'Pulsera de la mano izquierda' });
  const page = await open({ ...PHONE, viewport: { width: 320, height: 568 } });
  await linked(page);
  await name(page).click();
  await page.getByRole('button', { name: 'Pulsera de la mano izquierda', exact: true }).click();
  await page.getByRole('heading', { name: 'Pulsera de la mano izquierda' }).waitFor();
  await page.waitForTimeout(150);
  await shot(page, 'ways-several-320');
  expect(await spare(page)).toEqual([0, 0]);
  // The name gives way: its arrow, the light and the history stay whole, one after the other.
  const boxes = await Promise.all(['.name button svg', '.link', '.to-history'].map((one) => page.locator(one).boundingBox()));
  for (const [i, box] of boxes.entries()) expect(box.x + box.width).toBeLessThanOrEqual(boxes[i + 1]?.x ?? 320);
});

it('goes over the other one when the first is not there, unless that was turned off', async () => {
  const { device } = both({ usb: false });
  const page = await open();
  await linked(page);
  // Wi-Fi took over, so there is nothing to say on the screen itself.
  await via(page);
  await page.getByText('Sin conexión').waitFor();
  await shot(page, 'ways-usb-offline-phone');
  await page.getByRole('radio', { name: 'USB' }).check();
  await done(page);
  await linked(page);
  let touch = await press(page);
  await until(() => w.outputs.get(device.id).way === 'wifi');
  await touch.up(1);
  await via(page);
  await page.getByRole('checkbox', { name: 'Cambiar si falla' }).uncheck();
  await done(page);
  // Now nothing takes its place, and the print says it before any touch.
  await stamp(page, 'Sin USB');
  await shot(page, 'ways-usb-lost-phone');
  const sent = w.outputs.get(device.id).requestedLevel;
  touch = await fingers(page);
  await touch.down(1, await centre(page.locator('.touch')));
  await page.waitForTimeout(400);
  await touch.up(1);
  expect([sent, w.outputs.get(device.id).requestedLevel]).toEqual([0, 0]);
  await stamp(page, 'Sin USB');
  w.devices[0].usb = true;
  await page.reload();
  await linked(page);
});

it('shows the way that plays while somebody else holds it', async () => {
  const { space, device } = both();
  w.lend(space, 'vera', { [device.id]: GRANT });
  const [ada, vera] = [await open(DESKTOP), await open(PHONE, { user: 'vera' })];
  await linked(ada);
  await linked(vera);
  await pick(vera, 'Wi-Fi');
  const touch = await press(vera);
  await until(() => w.outputs.get(device.id)?.way === 'wifi');
  await via(ada);
  await ada.locator('label', { hasText: 'Wi-Fi' }).getByText('En uso').waitFor();
  await touch.up(1);
  // Three places say it, and `waitFor` takes only one.
  await until(async () => (await ada.getByText('En uso').count()) === 0);
});

it('somebody it is shared with chooses too', async () => {
  const { space, device } = both();
  w.lend(space, 'vera', { [device.id]: GRANT });
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await shot(page, 'ways-guest-phone');
  await pick(page, 'Wi-Fi');
  await (await press(page)).up(1);
  expect(routes()[0]).toEqual({ way: 'wifi', failover: undefined });
});

for (const [what, seed] of [
  ['Wi-Fi', () => w.seed({ online: true })],
  ['USB', () => w.keyOf(w.seed({ linked: false, usb: true }).device.id)],
  ['the simulator', () => w.seed({ linked: false })],
])
  it(`shows and sends nothing new with ${what} alone`, async () => {
    seed();
    const page = await open(PHONE);
    await page.locator('.touch').waitFor();
    await until(() => w.sockets.size > 0);
    await page.locator('.link', { hasText: what === 'the simulator' ? 'Simulador' : 'Puesto' }).waitFor();
    expect(await name(page).count()).toBe(0);
    expect(await page.getByText(/USB|Wi-Fi|Conexión/).count()).toBe(0);
    await (await press(page)).up(1);
    for (const hold of holds()) expect(Object.keys(hold).sort()).toEqual(['at', 'device', 'level', 'mode', 'type']);
  });

for (const [size, options] of [['phone', PHONE], ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }]])
  it(`Devices shows both ways, and Connection takes each away on its own (${size})`, async () => {
    const { device } = both();
    const page = await open(options, { path: '/#/devices' });
    await page.getByRole('link', { name: 'Collar USB · Wi-Fi', exact: true }).click();
    await page.getByRole('link', { name: 'Conexión USB · Wi-Fi', exact: true }).click();
    await page.getByText('Pixel 9').waitFor();
    await shot(page, `ways-device-${size}`);
    await page.getByRole('button', { name: 'Quitar Wi-Fi' }).click();
    await page.getByRole('heading', { name: 'Quitar el Wi-Fi de Collar' }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Quitar', exact: true }).click();
    await page.getByRole('button', { name: 'Quitar Wi-Fi' }).waitFor({ state: 'detached' });
    // With one way there is nothing to choose.
    expect(await page.getByText(/Preferida|Cambiar si falla/).count()).toBe(0);
    await page.getByRole('button', { name: 'Quitar USB de Pixel 9' }).click();
    await page.getByText('Simulador', { exact: true }).waitFor();
    expect([w.keys, w.connections[0].deviceIds, w.devices.length]).toEqual([[], [], 1]);
    expect(device.name).toBe('Collar');
  });
