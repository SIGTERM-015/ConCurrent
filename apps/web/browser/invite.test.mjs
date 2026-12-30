import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, lent, fits } from './harness.mjs';
import { chooseKind, goOn, inviteUrl, linkAt, openDevice, openPerson, ownOne, unfold } from './people.mjs';

const NARROW = { ...PHONE, viewport: { width: 320, height: 568 } };
const GRANT = lent();
/** What an invitation starts from. */
const NONE = { ...GRANT, vibrate: false, maxIntensity: 20 };
/** An owner with a device for each of these names, all linked. */
function world(...names) {
  const { space, device } = w.seed();
  device.name = names[0];
  const devices = [device, ...names.slice(1).map((name, i) => ({ ...device, id: `d${i + 2}`, name }))];
  w.devices = devices;
  w.connections[0].deviceIds = devices.map((d) => d.id);
  return { space, devices, ids: devices.map((d) => d.id) };
}
const member = (userId) => w.members.find((m) => m.userId === userId);
const sent = () => [...w.invitations.values()];
const made = () => w.hits('POST', /\/invitations$/);
const row = (page, name) => page.locator('.row', { hasText: name });
const create = (page) => page.getByRole('button', { name: 'Crear enlace' });
const save = async (page) => {
  await page.getByRole('button', { name: 'Guardar' }).click();
  // The words of the save before may still be there, so what counts is that the editor is gone.
  await page.locator('.grant-editor').waitFor({ state: 'detached' });
  await page.getByText('Permiso guardado').first().waitFor();
};

for (const [size, options] of [['phone', PHONE], ['320', NARROW], ['desktop', DESKTOP]])
  it(`invites one person to two devices, with a general permission and another for one of them (${size})`, async () => {
    const { ids } = world('Collar', 'Pulsera', 'Tobillera');
    const page = await open(options, { path: '/#/access' });
    await chooseKind(page, 'Una persona');
    await page.getByRole('heading', { name: 'Aparatos', level: 1 }).waitFor();
    // Nothing is chosen for the owner.
    expect(await page.locator('main input:checked').count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Seguir' }).isDisabled()).toBe(true);
    await page.getByLabel('Collar').check();
    await page.getByLabel('Pulsera').check();
    expect(await page.getByLabel('Todos').isChecked()).toBe(false);
    await shot(page, `invite-devices-${size}`);
    await goOn(page);
    await page.getByLabel('Su nombre').fill('Vera');
    await shot(page, `invite-name-${size}`);
    await goOn(page);
    await page.getByRole('heading', { name: 'Permisos', level: 1 }).waitFor();
    for (const mode of ['Vibración', 'Sonido', 'Electro']) expect(await page.getByLabel(mode).isChecked()).toBe(false);
    expect(await page.getByLabel('Sin límites').isChecked()).toBe(false);
    await page.getByLabel('Vibración').check();
    await page.getByRole('link', { name: 'Por aparato' }).click();
    await page.getByRole('heading', { name: 'Por aparato', level: 1 }).waitFor();
    expect(await row(page, /Collar|Pulsera|Tobillera/).allInnerTexts().then((all) => all.map((text) => text.split('\n').slice(0, 2).map((line) => line.trim())))).toEqual([['Collar', 'Generales'], ['Pulsera', 'Generales']]);
    await openDevice(page, 'Pulsera');
    await ownOne(page);
    await page.getByLabel(/^Máximo/).fill('60');
    await page.getByLabel('Electro').check();
    await shot(page, `invite-own-${size}`);
    await page.getByRole('button', { name: 'Guardar' }).click();
    await page.getByRole('heading', { name: 'Por aparato', level: 1 }).waitFor();
    await row(page, 'Pulsera').getByText('Vibración y electro, hasta 60 %').waitFor();
    await row(page, 'Collar').getByText('Generales').waitFor();
    await fits(page);
    await shot(page, `invite-by-device-${size}`);
    await page.getByRole('link', { name: 'Permisos' }).click();
    // The row says which one does not follow.
    await page.getByRole('link', { name: 'Por aparato Pulsera' }).waitFor();
    await fits(page);
    await shot(page, `invite-permissions-${size}`);
    await create(page).click();
    await page.getByRole('heading', { name: 'Vera', level: 1 }).waitFor();
    await inviteUrl(page);
    await shot(page, `invite-done-${size}`);
    await fits(page);
    expect(made().map((r) => r.body)).toEqual([
      { kind: 'member', name: 'Vera', devices: [ids[0], ids[1]], grant: { ...NONE, vibrate: true }, own: { [ids[1]]: { ...NONE, vibrate: true, shock: true, maxIntensity: 60 } } },
    ]);

    const vera = await open(PHONE, { user: 'vera', path: new URL(await inviteUrl(page)).pathname });
    await vera.getByText('Pulsera. Vibración y electro, hasta 60 %').waitFor();
    await vera.getByRole('button', { name: 'Aceptar' }).tap();
    await linked(vera);
    expect(member('vera').grants).toEqual({ [ids[0]]: { ...NONE, vibrate: true }, [ids[1]]: { ...NONE, vibrate: true, shock: true, maxIntensity: 60 } });
  });

it('invites to all the devices that there are now', async () => {
  const { ids } = world('Collar', 'Pulsera', 'Tobillera');
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Enlace público');
  await page.getByLabel('Todos').check();
  for (const name of ['Collar', 'Pulsera', 'Tobillera']) expect(await page.getByLabel(name).isChecked()).toBe(true);
  await goOn(page);
  await goOn(page);
  await create(page).click();
  await inviteUrl(page);
  expect(sent()).toEqual([{ kind: 'guest', devices: ids, grant: NONE }]);
  await page.getByRole('link', { name: 'Acceso' }).click();
  await row(page, 'Enlace público').waitFor();
  // For all of them and without an end, there is nothing to say.
  expect(await row(page, 'Enlace público').locator('small').count()).toBe(0);
});

it('sends nothing about a device that was taken out again', async () => {
  const { ids } = world('Collar', 'Pulsera', 'Tobillera');
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Todos').check();
  await goOn(page);
  await page.getByLabel('Su nombre').fill('Vera');
  await goOn(page);
  await page.getByRole('link', { name: 'Por aparato' }).click();
  await openDevice(page, 'Tobillera');
  await ownOne(page);
  await page.getByLabel('Electro').check();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await row(page, 'Tobillera').getByText('Electro, hasta 20 %').waitFor();
  await page.goto(`${w.origin}/#/access/invite/devices`);
  await page.getByLabel('Tobillera').uncheck();
  await goOn(page);
  await goOn(page);
  await page.getByRole('heading', { name: 'Permisos', level: 1 }).waitFor();
  await page.getByRole('link', { name: 'Por aparato' }).click();
  await row(page, 'Collar').waitFor();
  expect(await row(page, 'Tobillera').count()).toBe(0);
  await page.getByRole('link', { name: 'Permisos' }).click();
  await create(page).click();
  await inviteUrl(page);
  expect(sent()).toEqual([{ kind: 'member', name: 'Vera', devices: [ids[0], ids[1]], grant: NONE }]);
});

it('skips the devices when there is one, and has no second level', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Su nombre').fill('Vera');
  await goOn(page);
  await page.getByRole('heading', { name: 'Permisos', level: 1, exact: true }).waitFor();
  expect(await page.locator('main .rows').count()).toBe(0);
});

it('keeps the draft on going back and on a reload, and starts anew the next time', async () => {
  world('Collar', 'Pulsera');
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Pulsera').check();
  await goOn(page);
  await page.getByLabel('Su nombre').fill('Vera');
  await goOn(page);
  await page.getByLabel('Sonido').check();
  await page.goBack();
  expect(await page.getByLabel('Su nombre').inputValue()).toBe('Vera');
  await page.getByRole('link', { name: 'Aparatos' }).click();
  expect(await page.getByLabel('Pulsera').isChecked()).toBe(true);
  expect(await page.getByLabel('Collar').isChecked()).toBe(false);
  await goOn(page);
  await goOn(page);
  await page.reload();
  expect(await page.getByLabel('Sonido').isChecked()).toBe(true);
  // Whoever leaves the steps must not find them half done for somebody else.
  await page.goto(`${w.origin}/#/access`);
  await page.getByText('Nadie todavía').waitFor();
  // Nor get to the end without the answers above it.
  await page.goto(`${w.origin}/#/access/invite/permissions`);
  await page.getByRole('heading', { name: 'Invitar', level: 1 }).waitFor();
  expect(made()).toEqual([]);
});

const toTheEnd = async (page) => {
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Su nombre').fill('Vera');
  await goOn(page);
  await page.getByLabel('Vibración').check();
};

it('makes one link with two quick taps, and going back does not make another', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access' });
  await toTheEnd(page);
  await create(page).evaluate((button) => (button.click(), button.click()));
  await inviteUrl(page);
  expect(made()).toHaveLength(1);
  await page.reload();
  await inviteUrl(page);
  await page.goBack();
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  expect(made()).toHaveLength(1);
});

it('finds the link again when the page is loaded before its answer comes', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access' });
  await toTheEnd(page);
  // It gets there, and the answer does not come back.
  await page.context().route(/\/invitations$/, async (route) => {
    if (route.request().method() === 'POST') await route.fetch();
    else await route.continue();
  });
  await create(page).click();
  await until(() => w.invitations.size === 1);
  await page.reload();
  await page.context().unroute(/\/invitations$/);
  await create(page).click();
  await inviteUrl(page);
  expect(w.invitations.size).toBe(1);
  expect(made()).toHaveLength(1);
});

it('does not take somebody back who left while it was saving, nor bring that link up the next time', async () => {
  const { space, ids } = world('Collar');
  w.lend(space, 'leo', { [ids[0]]: GRANT });
  const page = await open(PHONE, { path: '/#/access' });
  let answer;
  const slow = () => new Promise((resolve) => (answer = resolve));
  let answered = slow();
  await toTheEnd(page);
  await page.context().route(/\/spaces\/[^/]+\/invitations$/, async (route) => {
    if (route.request().method() === 'POST') await answered;
    await route.continue();
  });
  await create(page).click();
  await page.getByRole('button', { name: 'Creando…' }).waitFor();
  await page.evaluate(() => (location.hash = '#/access'));
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  answer();
  // It is in the list.
  await page.getByText('Sin usar', { exact: true }).waitFor();
  expect(new URL(page.url()).hash).toBe('#/access');
  await page.getByRole('link', { name: 'Invitar', exact: true }).click();
  await page.getByRole('heading', { name: 'Invitar', level: 1 }).waitFor();
  expect(w.invitations.size).toBe(1);

  answered = slow();
  await page.context().route('**/grants/leo', async (route) => (await answered, route.continue()));
  await page.goto(`${w.origin}/#/access/person/leo/${ids[0]}`);
  await page.getByLabel(/^Máximo/).fill('5');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await page.evaluate(() => (location.hash = '#/devices'));
  answer();
  await until(() => member('leo').grants[ids[0]].maxIntensity === 5);
  await page.waitForTimeout(500);
  expect(new URL(page.url()).hash).toBe('#/devices');
});

it('takes back a link that nobody saw when something else is chosen after it', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access' });
  await toTheEnd(page);
  await page.getByLabel('Electro').check();
  await page.context().route(/\/invitations$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.abort();
  });
  await create(page).click();
  await page.getByRole('alert').getByText('No hay conexión con el servidor').waitFor();
  await page.context().unroute(/\/invitations$/);
  await page.getByLabel('Electro').uncheck();
  await create(page).click();
  await inviteUrl(page);
  expect(sent()).toEqual([{ kind: 'member', name: 'Vera', devices: [w.devices[0].id], grant: { ...NONE, vibrate: true } }]);
});

it('says why when the server says no, and one more try makes one link', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access' });
  await toTheEnd(page);
  await page.context().route(/\/invitations$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 429, json: { error: 'rate_limited' } }) : route.continue()));
  await create(page).click();
  await page.getByRole('alert').getByText('Demasiadas peticiones').waitFor();
  await page.context().unroute(/\/invitations$/);
  await create(page).click();
  await inviteUrl(page);
  expect(w.invitations.size).toBe(1);
});

it('a change of the general permission reaches the devices that follow it and no other, and says which before', async () => {
  const { space, ids } = world('Collar', 'Pulsera', 'Tobillera');
  const own = { ...GRANT, maxIntensity: 15 };
  w.lend(space, 'vera', { [ids[0]]: { ...GRANT }, [ids[1]]: own, [ids[2]]: { ...GRANT, paused: true } }, { general: GRANT, follows: [ids[0], ids[2]] });
  const page = await open(PHONE, { path: '/#/access' });
  await openPerson(page, 'Vera');
  await row(page, 'Generales').first().getByText('Vibración, hasta 40 %').waitFor();
  await row(page, 'Pulsera').getByText('Vibración, hasta 15 %').waitFor();
  await row(page, 'Tobillera').getByText('En pausa · Generales').waitFor();
  await shot(page, 'person-phone');
  await openDevice(page, 'Generales');
  await page.getByLabel(/^Máximo/).fill('70');
  await page.getByRole('button', { name: 'Guardar' }).click();
  // It lets them do more, so nothing is saved before a yes.
  const ask = page.getByRole('dialog', { name: 'Permisos generales' });
  await ask.getByText('Collar: Vibración, hasta 70 %.').waitFor();
  await ask.getByText('Tobillera: En pausa · Vibración, hasta 70 %.').waitFor();
  expect(await ask.getByText('Pulsera').count()).toBe(0);
  await page.waitForTimeout(150);
  await shot(page, 'person-general-phone');
  expect(member('vera').general).toEqual(GRANT);
  await ask.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Permiso guardado').first().waitFor();
  expect(member('vera').grants).toEqual({ [ids[0]]: { ...GRANT, maxIntensity: 70 }, [ids[1]]: own, [ids[2]]: { ...GRANT, maxIntensity: 70, paused: true } });
  // Less needs no yes.
  await openDevice(page, 'Generales');
  await page.getByLabel(/^Máximo/).fill('5');
  await save(page);
  expect(member('vera').grants[ids[1]]).toEqual(own);
  expect(member('vera').grants[ids[0]].maxIntensity).toBe(5);
});

it('a device gets a permission of its own, and goes back to the general one', async () => {
  const { space, ids } = world('Collar', 'Pulsera');
  w.lend(space, 'vera', { [ids[0]]: { ...GRANT }, [ids[1]]: { ...GRANT } }, { general: GRANT, follows: [...ids] });
  const page = await open(PHONE, { path: `/#/access/person/vera/${ids[1]}` });
  await page.getByRole('heading', { name: 'Pulsera', level: 1 }).waitFor();
  expect(await page.getByLabel('Usar los generales').isChecked()).toBe(true);
  expect(await page.locator('.grant-editor').count()).toBe(0);
  await ownOne(page);
  await page.getByLabel(/^Máximo/).fill('10');
  await save(page);
  await row(page, 'Pulsera').getByText('Vibración, hasta 10 %').waitFor();
  await row(page, 'Collar').getByText('Generales').waitFor();
  expect(member('vera').grants).toEqual({ [ids[0]]: GRANT, [ids[1]]: { ...GRANT, maxIntensity: 10 } });
  await openDevice(page, 'Pulsera');
  await page.locator('.row', { hasText: 'Usar los generales' }).getByText('Vibración, hasta 40 %').waitFor();
  await page.getByLabel('Usar los generales').check();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await row(page, 'Pulsera').getByText('Generales').waitFor();
  expect(member('vera')).toMatchObject({ follows: ids, grants: { [ids[1]]: GRANT } });
});

it('the switch of one device touches no other, and opens one that they did not have with the general permission', async () => {
  const { space, ids } = world('Collar', 'Pulsera', 'Tobillera');
  const own = { ...GRANT, maxIntensity: 15 };
  w.lend(space, 'vera', { [ids[0]]: { ...GRANT }, [ids[1]]: own }, { general: GRANT, follows: [ids[0]] });
  w.lend(space, 'leo', { [ids[0]]: { ...GRANT } }, { general: GRANT, follows: [ids[0]] });
  const page = await open(PHONE, { path: '/#/access/person/vera' });
  const flip = (name) => page.getByRole('switch', { name: `Vera puede usar ${name}` });
  await flip('Pulsera').click();
  await row(page, 'Pulsera').getByText('En pausa · Vibración, hasta 15 %').waitFor();
  expect(member('vera').grants).toEqual({ [ids[0]]: GRANT, [ids[1]]: { ...own, paused: true } });
  expect(await flip('Tobillera').getAttribute('aria-checked')).toBe('false');
  await flip('Tobillera').click();
  await row(page, 'Tobillera').getByText('Generales').waitFor();
  expect(member('vera').grants).toEqual({ [ids[0]]: GRANT, [ids[1]]: { ...own, paused: true }, [ids[2]]: GRANT });
  await flip('Pulsera').click();
  await until(() => !member('vera').grants[ids[1]].paused);
  expect(member('leo').grants).toEqual({ [ids[0]]: GRANT });
  // The limits of one that is held back can change, and it stays held back.
  await flip('Pulsera').click();
  await row(page, 'Pulsera').getByText(/En pausa/).waitFor();
  await openDevice(page, 'Pulsera');
  await page.getByLabel(/^Máximo/).fill('12');
  await save(page);
  expect(member('vera').grants[ids[1]]).toEqual({ ...own, maxIntensity: 12, paused: true });
});

it('a person from before has no general permission, and nothing changes for them when they get one', async () => {
  const { space, ids } = world('Collar', 'Pulsera', 'Tobillera');
  const before = { [ids[0]]: { ...GRANT, maxIntensity: 55 }, [ids[1]]: { ...GRANT, sound: true } };
  w.lend(space, 'vera', { ...before });
  const page = await open(PHONE, { path: '/#/access/person/vera' });
  await row(page, 'Generales').getByText('Ninguno').waitFor();
  await row(page, 'Collar').getByText('Vibración, hasta 55 %').waitFor();
  // Without a general one there is nothing to open the other device with, so it asks for its own.
  expect(await page.getByRole('switch', { name: 'Vera puede usar Tobillera' }).count()).toBe(0);
  await shot(page, 'person-from-before-phone');
  await openDevice(page, 'Generales');
  await page.getByLabel('Sin límites').check();
  await save(page);
  expect(member('vera').grants).toEqual(before);
  await row(page, 'Generales').getByText('Todo, sin límites').waitFor();
  await row(page, 'Collar').getByText('Vibración, hasta 55 %').waitFor();
  await openDevice(page, 'Tobillera');
  await page.getByLabel('Vibración').check();
  await save(page);
  expect(member('vera').grants).toEqual({ ...before, [ids[2]]: { ...NONE, vibrate: true } });
});

it('changes a link on both levels, and never for a device that it does not open', async () => {
  const { ids } = world('Collar', 'Pulsera', 'Tobillera');
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: { ...GRANT }, devices: [ids[0], ids[1]] });
  const page = await open(PHONE, { path: linkAt('AAAA-BBBB-CCCC') });
  await page.getByRole('heading', { name: 'Fiesta', level: 1 }).waitFor();
  expect(await row(page, 'Tobillera').count()).toBe(0);
  await openDevice(page, 'Pulsera');
  await ownOne(page);
  await page.getByLabel(/^Máximo/).fill('80');
  await save(page);
  await row(page, 'Pulsera').getByText('Vibración, hasta 80 %').waitFor();
  await shot(page, 'link-two-levels-phone');
  await openDevice(page, 'Generales');
  await page.getByLabel(/^Máximo/).fill('10');
  await save(page);
  expect(sent()).toEqual([{ kind: 'guest', name: 'Fiesta', devices: [ids[0], ids[1]], grant: { ...GRANT, maxIntensity: 10 }, own: { [ids[1]]: { ...GRANT, maxIntensity: 80 } } }]);
  // Held back as a whole, and on again, with both as they were.
  await page.getByRole('link', { name: 'Acceso' }).click();
  const flip = page.getByRole('switch', { name: 'Fiesta puede usarlo' });
  await flip.click();
  await until(() => sent()[0].grant.paused && sent()[0].own[ids[1]].paused);
  await until(async () => (await flip.getAttribute('aria-checked')) === 'false' && (await flip.isEnabled()));
  await flip.click();
  await until(() => !sent()[0].grant.paused && !sent()[0].own[ids[1]].paused);
  await page.goto(`${w.origin}${linkAt('AAAA-BBBB-CCCC')}/${ids[1]}`);
  await page.getByLabel('Usar los generales').check();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await row(page, 'Pulsera').getByText('Generales').waitFor();
  expect(sent()).toEqual([{ kind: 'guest', name: 'Fiesta', devices: [ids[0], ids[1]], grant: { ...GRANT, maxIntensity: 10 } }]);
});

it('shows the screen above for an address that is not there any more', async () => {
  const { space, ids } = world('Collar');
  w.lend(space, 'vera', { [ids[0]]: GRANT });
  const page = await open(PHONE, { path: '/#/access/person/nobody' });
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await page.goto(`${w.origin}/#/access/link/ZZZZ-ZZZZ-ZZZZ`);
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await page.goto(`${w.origin}/#/access/person/vera/gone`);
  await page.getByRole('heading', { name: 'Vera', level: 1 }).waitFor();
});

it('says what is set behind the other settings without opening them', async () => {
  const { space, ids } = world('Collar');
  w.lend(space, 'vera', { [ids[0]]: { ...GRANT, shock: true, warn: 0, cooldown: 60, games: true, schedule: [{ day: 5, start: '19:00', end: '21:00' }], expiresAt: '2099-06-01T10:00:00.000Z' } });
  const page = await open(PHONE, { path: `/#/access/person/vera/${ids[0]}` });
  const text = await page.locator('.behind summary small').innerText();
  for (const part of ['Vibra antes', '10 s seguidos', 'Espera de 1 min', 'Juegos', 'Hasta el 1 de junio', 'Vie 20:00–22:00']) expect(text).toContain(part);
  expect(await page.getByLabel('Espera entre usos').isVisible()).toBe(false);
  await shot(page, 'more-settings-phone');
});

for (const [size, options] of [['phone', PHONE], ['320-dark', { ...NARROW, colorScheme: 'dark' }], ['desktop', DESKTOP]])
  it(`shows many people and devices, paused, expired and without a name (${size})`, async () => {
    const names = ['Collar', 'Pulsera', 'Tobillera', ...Array.from({ length: 12 }, (_, i) => `Aparato ${i + 4}`), 'Un aparato con un nombre larguísimo'];
    const { space, ids } = world(...names);
    const on = (some, grant = GRANT) => Object.fromEntries(some.map((id) => [id, { ...grant }]));
    w.lend(space, 'vera', on(ids), { general: GRANT, follows: ids });
    w.lend(space, 'leo', on([ids[0], ids[1], ids[15], ids[4]]));
    w.lend(space, 'noa', { ...on([ids[0]]), ...on([ids[1]], { ...GRANT, paused: true }), ...on([ids[2]], { ...GRANT, expiresAt: '2020-01-01T00:00:00.000Z' }), ...on([ids[3]], NONE) });
    w.lend(space, 'anon', on([ids[2]]), { name: null });
    w.lend(space, 'long', on([ids[15]]), { name: 'Maximiliana-Wilhelmina von Hohenzollern-Sig' });
    for (let i = 0; i < 25; i++) w.lend(space, `p${i}`, on([ids[i % 16]]), { name: `Persona ${i}` });
    const page = await open(options, { path: '/#/access' });
    await page.getByText('Sin nombre').waitFor();
    const says = async (name) => (await row(page, name).locator('small').allInnerTexts()).join().replaceAll('\u00a0', ' ');
    // On every device, so there is nothing to say.
    expect(await says('Vera')).toBe('');
    expect(await says('Leo')).toBe('Collar, Pulsera y 2 más');
    expect(await says('Noa')).toBe('Collar · Solo mirar: Aparato 4 · En pausa: Pulsera · Caducado: Tobillera');
    expect(await page.locator('.row:has(.mini)').count()).toBe(30);
    await fits(page);
    await page.waitForTimeout(150);
    await shot(page, `many-${size}`);
    await openPerson(page, 'Noa');
    await row(page, 'Tobillera').getByText('Caducado', { exact: true }).waitFor();
    expect(await page.getByRole('switch', { name: 'Noa puede usar Tobillera' }).count()).toBe(0);
    await fits(page);
    await shot(page, `many-person-${size}`);
    await page.goto(`${w.origin}/#/access/invite`);
    await page.getByRole('button', { name: /^Una persona/ }).click();
    await page.getByLabel('Todos').check();
    await fits(page);
    await shot(page, `many-invite-${size}`);
  });

it('pauses everyone on every device, and says on which one it did not work', async () => {
  const { space, ids } = world('Collar', 'Pulsera');
  w.lend(space, 'vera', { [ids[0]]: { ...GRANT }, [ids[1]]: { ...GRANT } });
  w.devices[0].paused = true;
  w.devices[0].pausedUntil = new Date(Date.now() + 600_000).toISOString();
  const page = await open(PHONE, { path: '/#/access' });
  await page.context().route(`**/devices/${ids[1]}`, (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { error: 'internal_error' } }) : route.continue()));
  await page.getByRole('button', { name: 'Pausar a todos' }).click();
  await page.getByRole('alert').getByText(/^Pulsera: /).waitFor();
  // The one that was going to end by itself does not any more.
  expect(w.devices.map(({ paused, pausedUntil }) => [paused, pausedUntil])).toEqual([[true, null], [false, null]]);
  await page.context().unroute(`**/devices/${ids[1]}`);
  await page.getByRole('button', { name: 'Pausar a todos' }).click();
  await until(() => w.devices.every((d) => d.paused));
  await page.getByRole('alert').waitFor({ state: 'detached' });
  await row(page, 'Vera').getByText('En pausa', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Reanudar a todos' }).click();
  await until(() => w.devices.every((d) => !d.paused));
  // Nobody's own permission was touched.
  expect(member('vera').grants).toEqual({ [ids[0]]: GRANT, [ids[1]]: GRANT });
});

it('removes somebody who had already left', async () => {
  const { space, ids } = world('Collar');
  w.lend(space, 'vera', { [ids[0]]: GRANT });
  const page = await open(PHONE, { path: '/#/access/person/vera' });
  await page.context().route('**/members/vera', (route) => {
    w.members = w.members.filter((m) => m.userId !== 'vera');
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
  await page.getByRole('button', { name: 'Quitar acceso' }).click();
  await page.getByRole('button', { name: 'Quitar', exact: true }).click();
  await page.getByText('Nadie todavía').waitFor();
  expect(new URL(page.url()).hash).toBe('#/access');
});

it('a webhook is not with people, and has one permission', async () => {
  const { space, ids } = world('Collar', 'Pulsera');
  w.lend(space, 'webhook:h1', { [ids[1]]: { ...GRANT } }, { name: 'Donaciones' });
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByText('Nadie todavía').waitFor();
  expect(await page.getByText('Donaciones').isVisible()).toBe(false);
  await unfold(page, 'Integraciones 1');
  await page.getByRole('link', { name: 'Donaciones Pulsera Vibración, hasta 40 %' }).click();
  await page.getByRole('heading', { name: 'Donaciones', level: 1 }).waitFor();
  await page.goto(`${w.origin}/#/access/person/webhook%3Ah1/general/${space.id}`);
  await page.getByRole('heading', { name: 'Donaciones', level: 1 }).waitFor();
  await page.getByLabel(/^Máximo/).fill('9');
  await save(page);
  expect(member('webhook:h1').grants).toEqual({ [ids[1]]: { ...GRANT, maxIntensity: 9 } });
});

it('a link that the server cannot read any more is not there to copy, and can be paused and revoked', async () => {
  world('Collar');
  const link = { kind: 'guest', name: 'Fiesta', grant: { ...GRANT }, devices: [w.devices[0].id], unreadable: true };
  w.invitations.set('AAAA-BBBB-CCCC', link);
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByRole('switch', { name: /Fiesta/ }).click();
  await until(() => link.grant.paused === true);
  await page.getByRole('link', { name: /^Fiesta/ }).click();
  await page.getByText('No se puede copiar').waitFor();
  expect([await page.locator('.code').count(), await page.getByLabel('Enlace de invitación').count(), await page.getByRole('button', { name: 'Copiar' }).count()]).toEqual([0, 0, 0]);
  await page.getByRole('button', { name: 'Anular' }).click();
  await page.locator('.action.danger').click();
  await until(() => w.invitations.size === 0);
});

it('copies the link and hands it to the share menu', async () => {
  world('Collar');
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'member', name: 'Vera', grant: { ...GRANT }, devices: [w.devices[0].id] });
  const page = await open(PHONE, {
    path: linkAt('AAAA-BBBB-CCCC'),
    init: `window.__sent = [];
      Object.defineProperty(navigator, 'share', { value: async (what) => void window.__sent.push(what.url), configurable: true });
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => void window.__sent.push(text) }, configurable: true });`,
  });
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByRole('button', { name: 'Copiar' }).click();
  await page.getByRole('button', { name: 'Copiado' }).waitFor();
  expect(await page.evaluate(() => window.__sent)).toEqual([`${w.origin}/g/AAAA-BBBB-CCCC`, `${w.origin}/g/AAAA-BBBB-CCCC`]);
});
