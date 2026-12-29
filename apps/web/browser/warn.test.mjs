import { expect, it } from 'vitest';
import { choose, DESKTOP, optionsOf, PHONE, w, open, shot, linked, until, holds, holding, line, pick, sending, lent, spare, fits } from './harness.mjs';
import { openDevice, openPerson } from './people.mjs';

const GRANT = lent({ shock: true, maxIntensity: 55, maxDuration: 12 });
const NAME = 'Vibrar antes';
const vera = (space, device, grant = GRANT) => w.lend(space, 'vera', { [device.id]: grant });
/** The row with the list, what it says, and the list itself, which covers it. */
const said = (page) => row(page).locator('.text, .picked').allInnerTexts();
const row = (page) => page.locator('.choice', { hasText: NAME });
const list = (page) => page.getByRole('button', { name: new RegExp(`^${NAME}`) });
const GENERAL = 'Vibrar antes de Electro';
/** The row for everyone, in the account or in a device, and its list. */
const everyone = (page) => ({ row: page.locator('.choice', { hasText: GENERAL }), list: page.getByRole('button', { name: new RegExp(`^${GENERAL}`) }) });
/** What it says, at the end of the row, and under its name where it comes from. */
const note = (page, text, from = []) => expect.poll(() => Promise.all([everyone(page).row.locator('.picked').innerText(), everyone(page).row.locator('small').allInnerTexts()]), { timeout: 5000 }).toEqual([text, [from].flat()]);
const account = async (page) => {
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('dialog').waitFor();
};

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]])
  it(`the account asks for it on every device, and one can have its own, also none, or go back (${size})`, async () => {
    const { space, device } = w.seed();
    w.devices.push({ ...device, id: 'band', name: 'Banda' });
    const page = await open(options);
    await linked(page);
    await account(page);
    await note(page, 'Opcional');
    await choose(everyone(page).list, 'Cada 10 min');
    await note(page, 'Cada 10 min');
    expect(w.hits('PATCH', /\/me$/).map((r) => r.body)).toEqual([{ warn: 600 }]);
    await shot(page, `warning-account-${size}`);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();

    await page.goto(`${w.origin}/#/devices/${device.id}`);
    await note(page, 'Cada 10 min', 'Como en tu cuenta');
    await fits(page);
    await shot(page, `warning-device-follows-${size}`);
    await choose(everyone(page).list, 'Opcional');
    await note(page, 'Opcional');
    expect(w.devices.map((d) => [d.name, d.warn])).toEqual([['Collar', null], ['Banda', 600]]);
    await shot(page, `warning-device-off-${size}`);
    await choose(everyone(page).list, 'Cada descarga');
    await note(page, 'Cada descarga');
    await shot(page, `warning-device-own-${size}`);
    // What it has of its own stays when the account changes, and it is still there after a reload.
    w.general = null;
    w.devices[1].warn = null;
    await page.reload();
    await note(page, 'Cada descarga');
    await choose(everyone(page).list, 'Como en tu cuenta: opcional');
    await note(page, 'Opcional', 'Como en tu cuenta');
    expect(w.hits('PATCH', /\/devices\//).map((r) => r.body)).toEqual([{ warn: null }, { warn: 0 }, { ownWarn: false }]);
    expect(w.spaces).toEqual([space]);
  });

it('the permissions of a person say where it is asked for, and can only make it more often', async () => {
  const { space, device } = w.seed();
  vera(space, device);
  Object.assign(device, { warn: 600 });
  w.general = 600;
  const page = await open(PHONE, { path: '/#/access' });
  await openPerson(page, 'Vera');
  await openDevice(page, 'Collar');
  // The row says it before it is opened.
  await page.locator('summary', { hasText: 'Más ajustes' }).getByText('Vibra antes').waitFor();
  await page.getByText('Más ajustes').tap();
  const sheet = page.locator('main');
  await row(sheet).getByText('Como en tu cuenta', { exact: true }).waitFor();
  expect(await row(sheet).locator('.picked').innerText()).toBe('Cada 10 min');
  await shot(page, 'warning-person-account-phone');
  expect(await optionsOf(list(sheet))).toEqual(['Como en tu cuenta: cada 10 min', 'Cada descarga', 'La primera cada']);
  await choose(list(sheet), 'Cada descarga');
  await row(sheet).getByText('Obligatorio', { exact: true }).waitFor();
  await shot(page, 'warning-person-phone');
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByText('Permiso guardado').waitFor();
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual({ ...GRANT, warn: 0 });
  // Saved, it goes back by itself.
  await page.getByRole('heading', { name: 'Vera', level: 1 }).waitFor();

  w.members.find((m) => m.userId === 'vera').grants[device.id] = GRANT;
  Object.assign(device, { warn: 60, ownWarn: true });
  await page.goto(`${w.origin}/#/access/person/vera/${device.id}`);
  await page.reload();
  await page.getByText('Más ajustes').tap();
  await row(sheet).getByText('Como en Collar', { exact: true }).waitFor();
  await shot(page, 'warning-person-device-phone');
});

it('is not in Access any more, and an old address goes there', async () => {
  const { space, device } = w.seed();
  vera(space, device);
  const page = await open(PHONE, { path: '/#/access/vibrate' });
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await page.getByRole('link', { name: /^Vera/ }).waitFor();
  expect(await page.getByText(GENERAL).count()).toBe(0);
});

it('the account of whoever has no device does not have it', async () => {
  const { space, device } = w.seed();
  vera(space, device);
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await account(page);
  await page.getByText('Idioma', { exact: true }).waitFor();
  expect(await page.getByText(GENERAL).count()).toBe(0);
});

it('the demo has it in the account and in its device', async () => {
  const page = await open(PHONE, { user: null, path: '/?demo' });
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await choose(everyone(page).list, 'Cada descarga');
  await note(page, 'Cada descarga');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).tap();
  await page.goto(`${w.origin}/?demo#/devices/collar-yours`);
  await note(page, 'Cada descarga', 'Como en tu cuenta');
  await choose(everyone(page).list, 'Opcional');
  await note(page, 'Opcional');
  await choose(everyone(page).list, 'Como en tu cuenta: cada descarga');
  await note(page, 'Cada descarga', 'Como en tu cuenta');
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['desktop', DESKTOP]])
  it(`whoever sends can choose it for a shock, and this phone remembers it (${size})`, async () => {
    w.seed();
    const page = await open(options);
    await linked(page);
    expect(await row(page).count()).toBe(0);
    await pick(page, 'Electro');
    const says = () => row(page).locator('.picked').innerText();
    expect(await says()).toBe('No');
    await shot(page, `warning-control-off-${size}`);
    await choose(list(page), 'Cada 30 min');
    expect(await says()).toBe('Cada 30 min');
    expect(Math.max(...(await spare(page)))).toBeLessThanOrEqual(0);
    await shot(page, `warning-control-${size}`);
    await choose(list(page), 'Cada descarga');
    await page.reload();
    await linked(page);
    await pick(page, 'Electro');
    expect(await says()).toBe('Cada descarga');
    if (!options.hasTouch) return;
    const print = () => page.locator('.touch').boundingBox();
    const { touch } = await holding(page);
    expect(holds()[0]).toMatchObject({ mode: 'shock', level: 20, warn: 0 });
    const before = await print();
    w.warn();
    // The level that comes is in sight, also on a short phone.
    await line(page, 'Luego, descarga al 20 %');
    expect(await page.locator('.number').isVisible()).toBe(false);
    expect(await print()).toEqual(before);
    await shot(page, `warning-vibrating-${size}`);
    await touch.up(1);
    await page.locator('.number').waitFor();
  });

it('someone who has to do it sees who requires it, and can only do it more often', async () => {
  const { space, device } = w.seed();
  vera(space, device, { ...GRANT, warn: 600 });
  const page = await open(PHONE, { user: 'vera' });
  await linked(page);
  await pick(page, 'Electro');
  await row(page).getByText('Lo exige Ada').waitFor();
  expect(await row(page).locator('.picked').innerText()).toBe('Cada 10 min');
  await shot(page, 'warning-asked-phone');
  expect(await optionsOf(list(page))).toEqual(['Cada 10 min, como exige Ada', 'Cada descarga', 'La primera cada']);
  await choose(list(page), 'Cada 5 min');
  expect(await said(page)).toEqual(['Vibrar antes', 'Cada 5 min']);

  // Before every shock there is nothing left to choose.
  w.members.find((m) => m.userId === 'vera').grants[device.id] = { ...GRANT, warn: 0 };
  w.push({ type: 'access' });
  await until(async () => (await row(page).count()) === 0 || (await list(page).count()) === 0);
  if (!(await row(page).count())) await pick(page, 'Electro');
  await row(page).getByText('Lo exige Ada').waitFor();
  expect(await row(page).locator('.picked').innerText()).toBe('Cada descarga');
  expect(await list(page).count()).toBe(0);
  await shot(page, 'warning-asked-always-phone');
});

it('a widget keeps it for its shocks', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/?widget=7&state=nonce-of-the-widget' });
  await row(page).getByText('Solo con Electro').waitFor();
  await choose(list(page), 'Cada descarga');
  await shot(page, 'warning-widget-phone');
  await pick(page, 'Electro');
  expect(await said(page)).toEqual(['Vibrar antes', 'Cada descarga']);
  await shot(page, 'warning-widget-shock-phone');
  await pick(page, 'Vibración');
  await page.getByRole('button', { name: 'Guardar widget' }).click();
  await page.getByRole('link', { name: 'Volver a la pantalla de inicio' }).waitFor();
  expect(w.hits('POST', /\/keys$/)[0].body.shot).toEqual({ mode: 'vibrate', intensity: 100, durationMs: 1000, otherModes: ['sound', 'shock'], warn: 0 });
});

it('the demo does it too, in a hold and in a tap', async () => {
  const page = await open(PHONE, { user: null, path: '/?demo' });
  await page.locator('.name button').tap();
  await page.getByRole('button', { name: 'Collar', exact: true }).tap();
  await pick(page, 'Electro');
  await choose(list(page), 'Cada descarga');
  await page.getByRole('button', { name: 'Toque', exact: true }).tap();
  const from = Date.now();
  await page.locator('.touch').tap();
  await line(page, 'Luego, descarga al');
  await page.waitForTimeout(250);
  await shot(page, 'warning-demo-vibrates-phone');
  await sending(page);
  expect(Date.now() - from).toBeGreaterThan(950);
  await page.locator('.link', { hasText: 'Simulador' }).waitFor();
  expect(Date.now() - from).toBeGreaterThan(1900);
});
