import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, holds, holding, fingers, centre, modesOf, stamp, lent, fits, twice } from './harness.mjs';
import { chooseKind, goOn, inviteUrl, linkAt, openDevice, openPerson, unfold } from './people.mjs';

const VERA = lent({ sound: true, maxIntensity: 55, maxDuration: 12, cooldown: 3, games: true, schedule: [{ day: 5, start: '19:00', end: '22:30' }] });
/** On the page of a link, for whoever is signed in. */
const accept = (page) => page.getByRole('button', { name: 'Aceptar', exact: true });

it('shows real grants and saves only what was changed', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: VERA });
  w.lend(space, 'leo');
  const page = await open(PHONE, { path: '/#/access' });
  await page.locator('.side .row', { hasText: 'Vera' }).getByText('Vibración y sonido, hasta 55 %').waitFor();
  await page.locator('.side .row', { hasText: 'Leo' }).getByText('Ningún aparato').waitFor();
  expect(await page.locator('.side .row:has(.mini) strong').allInnerTexts()).toEqual(['Leo', 'Vera']);
  await shot(page, 'people-phone');
  await openPerson(page, 'Leo');
  await page.locator('.row', { hasText: 'Collar' }).getByText('Sin permiso').waitFor();
  await page.getByRole('link', { name: 'Acceso' }).tap();
  await openPerson(page, 'Vera');
  await page.getByText('Vibración y sonido, hasta 55 %').waitFor();
  await openDevice(page, 'Collar');
  // With nothing changed there is nothing to save.
  expect(await page.getByRole('button', { name: 'Guardar' }).count()).toBe(0);
  await page.getByLabel('Electro').check();
  await shot(page, 'people-vera-phone');
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByText('Permiso guardado').first().waitFor();
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual({ ...VERA, shock: true });
});

it('cannot open, and so cannot save, a grant that did not load', async () => {
  w.seed();
  const page = await open(PHONE);
  await linked(page);
  await page.context().route('**/people', (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await page.locator('.nav button', { hasText: 'Acceso' }).tap();
  await page.getByText('La lista no ha cargado.').waitFor();
  expect(await page.locator('.side .row').count()).toBe(0);
});

it('makes a public link with everything off, and whoever opens it gets in without an account and sees only what is theirs', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Enlace público');
  await goOn(page);
  for (const mode of ['Vibración', 'Sonido', 'Electro']) expect(await page.getByLabel(mode).isChecked()).toBe(false);
  await page.getByLabel('Vibración').check();
  await page.getByLabel(/^Máximo/).fill('30');
  await shot(page, 'invite-phone');
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const url = await inviteUrl(page);
  await shot(page, 'invite-link-phone');
  await page.getByText('Cualquiera que tenga el enlace · No caduca').waitFor();
  expect(await page.locator('.code').innerText()).toBe([...w.invitations.keys()][0]);
  expect([...w.invitations.values()][0].grant).toMatchObject({ vibrate: true, sound: false, shock: false, maxIntensity: 30, games: false });

  const guest = await open(PHONE, { user: null });
  await guest.getByText('Tengo un código de invitación').tap();
  await shot(guest, 'sign-in-code-phone');
  await guest.getByLabel('Código de invitación').fill(url.split('/g/')[1]);
  await guest.getByRole('button', { name: 'Usar código' }).tap();
  await linked(guest);
  await guest.getByText('De Ada', { exact: true }).waitFor();
  expect(await guest.locator('.nav button').allInnerTexts()).toEqual(['Control']);
  expect(await modesOf(guest)).toEqual(['Vibración']);
  await shot(guest, 'guest-phone');
  const touch = await fingers(guest);
  const at = await centre(guest.locator('.touch'));
  await touch.down(1, at);
  await touch.move(1, { x: at.x, y: at.y - 300 });
  await until(() => holds().at(-1)?.level === 30);
  await shot(guest, 'guest-limit-phone');
  await touch.up(1);

  await page.locator('.row', { hasText: 'Collar' }).getByText('Vibración, hasta 30 %').waitFor();
  await page.getByRole('link', { name: 'Acceso' }).tap();
  await shot(page, 'link-public-phone');
  await page.getByRole('link', { name: 'Enlace público', exact: true }).tap();
  await page.getByRole('button', { name: 'Anular' }).tap();
  await page.getByText('Anular el enlace').waitFor();
  await page.waitForTimeout(100);
  await page.locator('.action.danger').tap();
  await page.getByText('Enlace anulado').first().waitFor();
  expect(w.invitations.size).toBe(0);
  w.drop(4403);
  await guest.getByText('Invitación terminada').waitFor();
});

const inviteVera = async (page) => {
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Su nombre').fill('Vera');
  await goOn(page);
  await page.getByLabel('Vibración').check();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  return new URL(await inviteUrl(page)).pathname;
};

it('invites someone without a device for good: who invites, sign in, and straight to the control', async () => {
  const { space, device } = w.seed();
  w.members[0].name = null;
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByText('Nadie todavía').waitFor();
  await chooseKind(page, 'Una persona');
  await page.getByLabel('Tu nombre').fill('Ada');
  await page.getByLabel('Su nombre').fill('Vera');
  await shot(page, 'invite-lasting-phone');
  await goOn(page);
  await page.getByLabel('Vibración').check();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const path = new URL(await inviteUrl(page)).pathname;
  await shot(page, 'link-lasting-phone');

  const out = await open(PHONE, { user: null, path });
  await out.getByRole('heading', { name: 'Ada te invita' }).waitFor();
  await out.getByText('Collar. Vibración, hasta 20 %.').waitFor();
  await out.getByText('Formulario de Clerk').waitFor();
  await shot(out, 'invites-you-phone');

  const vera = await open(PHONE, { user: 'vera', path });
  await accept(vera).tap();
  await linked(vera);
  await vera.getByText('De Ada', { exact: true }).waitFor();
  expect(new URL(vera.url()).pathname).toBe('/');
  await vera.reload();
  await vera.getByText('De Ada', { exact: true }).waitFor();

  const leo = await open(PHONE, { user: 'leo', path });
  await leo.getByText('Enlace ya usado').waitFor();
  await leo.getByRole('link', { name: 'Ir a ConCurrent' }).tap();
  await leo.getByText('¿Qué vas a controlar?').waitFor();

  // Its link is used, so its screen is the one above now.
  await page.reload();
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await openPerson(page, 'Vera');
  await page.getByRole('button', { name: 'Quitar acceso' }).tap();
  await page.getByRole('button', { name: 'Quitar', exact: true }).tap();
  await page.getByText('Acceso quitado').first().waitFor();
  await page.getByText('Nadie todavía').waitFor();
  expect(w.members).toMatchObject([{ spaceId: space.id, userId: 'ada', name: 'Ada' }]);
  expect(w.devices).toMatchObject([{ id: device.id }]);
});

it('keeps the links that were sent, to change what they allow or take them back', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/access' });
  const path = await inviteVera(page);
  await page.getByRole('link', { name: 'Acceso' }).tap();
  await page.reload();
  await page.getByText('Sin usar', { exact: true }).waitFor();
  await shot(page, 'links-phone');
  await page.getByRole('link', { name: /^Vera/ }).tap();
  expect(await inviteUrl(page)).toBe(w.origin + path);
  await page.locator('.row', { hasText: 'Collar' }).tap();
  await page.getByRole('heading', { name: 'Collar', level: 1 }).waitFor();
  await page.getByLabel('Electro').check();
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.locator('.row', { hasText: 'Collar' }).getByText('Vibración y electro, hasta 20 %').waitFor();
  await page.getByRole('button', { name: 'Anular' }).tap();
  await page.locator('.action.danger').tap();
  await page.getByText('Enlace anulado').first().waitFor();
  expect(w.invitations.size).toBe(0);
  const late = await open(PHONE, { user: null, path });
  await late.getByText('Invitación terminada').waitFor();
});

it('says so when somebody took a link before it was revoked, and shows who', async () => {
  const { space, device } = w.seed();
  const link = { kind: 'member', name: 'Vera', grant: { ...VERA }, devices: [device.id] };
  w.invitations.set('AAAA-BBBB-CCCC', link);
  const page = await open(PHONE, { path: linkAt('AAAA-BBBB-CCCC') });
  await page.getByRole('button', { name: 'Anular' }).tap();
  link.usedBy = 'vera';
  w.lend(space, 'vera', { [device.id]: VERA });
  await page.locator('.action.danger').tap();
  await page.getByText('Ya lo ha usado alguien').first().waitFor();
  await page.getByRole('heading', { name: 'Acceso', level: 1 }).waitFor();
  await page.getByRole('link', { name: /^Vera/ }).getByText('Vibración y sonido, hasta 55 %').waitFor();
  expect(await page.getByText('Enlace anulado').count()).toBe(0);
});

it('someone new types the code they were sent, or pastes its link', async () => {
  w.seed();
  const owner = await open(PHONE, { path: '/#/access' });
  const path = await inviteVera(owner);
  const page = await open(PHONE, { user: 'vera' });
  await shot(page, 'code-phone');
  await page.getByLabel('Código de invitación').fill('https://example.com/');
  await page.getByRole('button', { name: 'Usar código' }).tap();
  await page.getByText('Ese código no es válido.').waitFor();
  await page.getByLabel('Código de invitación').fill(path.slice(3).toLowerCase());
  await page.getByRole('button', { name: 'Usar código' }).tap();
  await accept(page).tap();
  await linked(page);
});

const accepts = () => w.hits('POST', /accept$/);
for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['phone-dark', { ...PHONE, colorScheme: 'dark' }]])
  it(`a link says who invites and for what, and nothing is accepted before the tap (${size})`, async () => {
    const { device } = w.seed();
    w.devices.push({ ...device, id: 'cuff', name: 'Pulsera' });
    w.invitations.set('AAAA-BBBB-CCCC', { kind: 'member', name: 'Vera', grant: { ...VERA }, own: { cuff: { ...VERA, sound: false, maxIntensity: 20 } }, devices: [device.id, 'cuff'] });
    const page = await open(options, { user: 'vera', path: '/g/AAAA-BBBB-CCCC' });
    await page.getByRole('heading', { name: 'Ada te invita' }).waitFor();
    await page.getByText('Collar. Vibración y sonido, hasta 55 %').waitFor();
    await page.getByText('Pulsera. Vibración, hasta 20 %').waitFor();
    await fits(page);
    await shot(page, `accept-${size}`);
    // Neither by staying, nor by loading it again, nor by leaving.
    await page.waitForTimeout(400);
    await page.reload();
    await accept(page).waitFor();
    await page.getByRole('link', { name: 'Ahora no' }).click();
    await page.getByText('¿Qué vas a controlar?').waitFor();
    expect([accepts(), w.members.map((m) => m.userId)]).toEqual([[], ['ada']]);
    // The link is still good.
    await page.goto(w.origin + '/g/AAAA-BBBB-CCCC');
    await twice(accept(page));
    await linked(page);
    expect(accepts()).toHaveLength(1);
    expect(w.members.map((m) => m.userId)).toEqual(['ada', 'vera']);
    // It was theirs already, so there is nothing to accept.
    await page.goto(w.origin + '/g/AAAA-BBBB-CCCC');
    await linked(page);
    expect(w.members).toHaveLength(2);
  });

it('says why a link cannot be accepted, and keeps the page when only the network failed', async () => {
  const { device } = w.seed();
  const link = { kind: 'member', name: 'Vera', grant: { ...VERA }, devices: [device.id] };
  w.invitations.set('AAAA-BBBB-CCCC', link);
  const own = await open(PHONE, { path: '/g/AAAA-BBBB-CCCC' });
  await accept(own).tap();
  await own.getByText('La invitación es tuya').waitFor();
  const page = await open(PHONE, { user: 'vera', path: '/g/AAAA-BBBB-CCCC' });
  await page.route('**/accept', (route) => route.abort());
  await accept(page).tap();
  await page.getByRole('alert').getByText('No hay conexión con el servidor').waitFor();
  await shot(page, 'accept-offline-phone');
  await page.unroute('**/accept');
  // Somebody was faster.
  link.usedBy = 'leo';
  await accept(page).tap();
  await page.getByText('Enlace ya usado').waitFor();
});

it('a member sees who shared with them, and nothing of the owner', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: VERA });
  const page = await open(PHONE, { user: 'vera', path: '/#/access' });
  await page.getByRole('heading', { name: 'Compartido contigo' }).waitFor();
  expect(await page.locator('.nav button').allInnerTexts()).toEqual(['Control', 'Acceso', 'Aparatos']);
  expect(await page.getByRole('button', { name: /Invitar|Pausar|Crear clave|Avisar/ }).count()).toBe(0);
  expect(await page.getByRole('link', { name: 'Invitar' }).count()).toBe(0);
  // Nothing to put in it.
  await until(() => w.hits('GET', /\/keys$/).length > 0);
  expect(await page.getByText(/Integraciones|OpenAPI/).count()).toBe(0);
  // An address of the owner is not one of theirs, and nothing of the owner was even asked for.
  for (const at of ['person/ada', 'invite', 'vibrate']) {
    await page.goto(`${w.origin}/#/access/${at}`);
    await page.getByRole('heading', { name: 'Compartido contigo' }).waitFor();
  }
  expect(w.requests.filter((r) => /\/(people|invitations|members)$/.test(r.path))).toEqual([]);
  await page.locator('.nav button', { hasText: 'Aparatos' }).tap();
  await page.getByText('No tienes ninguno propio.').waitFor();
  expect(await page.getByRole('button', { name: /Quitar|Collar/ }).count()).toBe(0);
});

it('pauses everyone in one tap, and they see it at once', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: VERA });
  const page = await open(PHONE, { path: '/#/access' });
  const vera = await open(PHONE, { user: 'vera' });
  await linked(vera);
  const { touch } = await holding(vera);
  await page.getByRole('button', { name: 'Pausar a todos' }).tap();
  await page.locator('.strip', { hasText: 'En pausa' }).waitFor();
  await shot(page, 'pause-people-phone');
  await stamp(vera, 'En pausa');
  await touch.up(1);
  await shot(vera, 'pause-person-phone');
  const before = holds().length;
  await touch.down(1, await centre(vera.locator('.touch')));
  await vera.waitForTimeout(500);
  await touch.up(1);
  expect(holds()).toHaveLength(before);
  await page.getByRole('button', { name: 'Reanudar a todos' }).tap();
  await linked(vera);
  expect(w.members.find((m) => m.userId === 'vera').grants[device.id]).toEqual(VERA);
});

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`turns one person off and on, and nobody else (${size})`, async () => {
    const { space, device } = w.seed();
    const grantOf = (id) => w.members.find((m) => m.userId === id).grants[device.id];
    for (const id of ['vera', 'leo']) w.lend(space, id, { [device.id]: { ...VERA } });
    w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: { ...VERA }, devices: [device.id] });
    const page = await open(options, { path: '/#/access' });
    const vera = await open(PHONE, { user: 'vera' });
    const leo = await open(PHONE, { user: 'leo' });
    await Promise.all([linked(vera), linked(leo)]);
    const { touch } = await holding(vera);
    await page.getByRole('switch', { name: 'Fiesta puede usarlo' }).tap();
    await until(() => w.invitations.get('AAAA-BBBB-CCCC').grant.paused === true);
    await page.locator('.row.off', { hasText: 'Fiesta' }).getByText('En pausa', { exact: true }).waitFor();
    await openPerson(page, 'Vera');
    const flip = page.getByRole('switch', { name: 'Vera puede usar Collar' });
    expect(await flip.getAttribute('aria-checked')).toBe('true');
    await flip.tap();
    await stamp(vera, 'En pausa');
    await touch.up(1);
    await until(async () => (await flip.getAttribute('aria-checked')) === 'false' && (await flip.isEnabled()));
    expect(grantOf('vera')).toEqual({ ...VERA, paused: true });
    expect(grantOf('leo')).toEqual(VERA);
    await page.getByText('En pausa · Vibración y sonido, hasta 55 %').waitFor();
    await fits(page);
    await page.waitForTimeout(200);
    await shot(page, `switch-${size}`);
    const before = holds().length;
    const other = await holding(leo);
    await other.touch.up(1);
    expect(holds().length).toBeGreaterThan(before);
    await flip.tap();
    await linked(vera);
    expect(grantOf('vera')).toEqual(VERA);
  });

const LONG = 'Maximiliana Fernández de Córdoba';
for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['desktop', DESKTOP]])
  it(`turns somebody off in the list on every device, and on again where they were (${size})`, async () => {
    const { space, device } = w.seed();
    const band = { ...device, id: 'band', name: 'Banda' };
    w.devices.push(band);
    w.connections[0].deviceIds.push(band.id);
    w.lend(space, 'vera', { [device.id]: { ...VERA }, band: { ...VERA, paused: true } }, { name: LONG });
    w.lend(space, 'leo', { [device.id]: { ...VERA, shock: true, maxIntensity: 100 }, band: { ...VERA } });
    // Nothing to turn off: one has ended, and the other has none.
    w.lend(space, 'noa', { [device.id]: { ...VERA, expiresAt: '2020-01-01T00:00:00.000Z' } });
    w.lend(space, 'eva');
    const page = await open(options, { path: '/#/access' });
    const vera = await open(PHONE, { user: 'vera' });
    await linked(vera);
    const { touch } = await holding(vera);
    const row = page.locator('.row', { hasText: LONG });
    const flip = page.getByRole('switch', { name: `${LONG} puede usarlo` });
    const says = (on) => until(async () => (await flip.getAttribute('aria-checked')) === String(on) && (await flip.isEnabled()));
    await row.getByText('En pausa: Banda').waitFor();
    await says(true);
    expect(await page.getByRole('switch', { name: /puede usarlo$/ }).count()).toBe(2);
    await fits(page);
    await shot(page, `people-on-${size}`);
    await flip.click();
    await stamp(vera, 'En pausa');
    await touch.up(1);
    await says(false);
    await page.locator('.row.off', { hasText: LONG }).getByText('En pausa', { exact: true }).waitFor();
    // One request, for all of it.
    expect(w.hits('PATCH', /./)).toHaveLength(1);
    await fits(page);
    await shot(page, `people-off-${size}`);

    // Their screen says the same.
    await openPerson(page, LONG);
    for (const name of ['Collar', 'Banda']) await until(async () => (await page.getByRole('switch', { name: `${LONG} puede usar ${name}` }).getAttribute('aria-checked')) === 'false');
    await page.getByRole('link', { name: 'Acceso' }).click();
    await flip.click();
    await says(true);
    await linked(vera);
    // The one that was paused by itself still is.
    await row.getByText('En pausa: Banda').waitFor();
    // One device from their screen turns them on there alone.
    await flip.click();
    await says(false);
    await openPerson(page, LONG);
    await page.getByRole('switch', { name: `${LONG} puede usar Banda` }).click();
    await until(async () => (await page.getByRole('switch', { name: `${LONG} puede usar Banda` }).getAttribute('aria-checked')) === 'true');
    await page.getByRole('link', { name: 'Acceso' }).click();
    await says(true);
    await row.getByText('En pausa: Collar').waitFor();
  });

it('says why somebody could not be turned off, and shows them on', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: { ...VERA } });
  const page = await open(PHONE, { path: '/#/access' });
  const flip = page.getByRole('switch', { name: 'Vera puede usarlo' });
  await flip.waitFor();
  await page.context().route('**/people/vera', failing);
  await flip.tap();
  await page.locator('.toast').first().waitFor();
  await until(async () => (await flip.getAttribute('aria-checked')) === 'true' && (await flip.isEnabled()));
});

it('makes a key for an assistant, with its address', async () => {
  const { device } = w.seed();
  const page = await open(PHONE, { path: '/#/access' });
  await unfold(page, 'Integraciones 0');
  await page.getByRole('link', { name: 'Crear clave' }).tap();
  await page.getByRole('heading', { name: 'Nueva clave' }).waitFor();
  await goOn(page);
  await page.getByLabel('Vibración').check();
  await shot(page, 'key-new-phone');
  await page.getByRole('button', { name: 'Crear clave', exact: true }).tap();
  expect(await page.getByLabel('Dirección MCP, para una IA', { exact: true }).inputValue()).toBe(w.origin + '/mcp');
  expect(await page.getByLabel('Dirección de la API', { exact: true }).inputValue()).toBe(w.origin + '/api/v1');
  const [code] = w.invitations.keys();
  expect(await page.getByLabel('Clave', { exact: true }).inputValue()).toBe('cc_sk_' + code);
  // The history of the browser keeps the address, and the code is all that it takes to use the key.
  expect(new URL(page.url()).hash).toBe(linkAt(code).slice(1));
  expect(await page.evaluate(() => (window.navigation?.entries() ?? []).map(({ url }) => url).join())).not.toContain(code);
  expect([...w.invitations.values()]).toMatchObject([{ kind: 'key', devices: [device.id] }]);
  await shot(page, 'key-ready-phone');
  await page.getByRole('link', { name: 'Acceso' }).tap();
  await page.getByRole('link', { name: 'Clave de API', exact: true }).waitFor();
  // It is not a person.
  await page.getByText('Nadie todavía').waitFor();
});

it('gives everything without limits in one tap, and comes back to what was set by hand', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/access' });
  await chooseKind(page, 'Enlace público');
  await goOn(page);
  await page.getByLabel('Sonido').check();
  await page.getByText('Más ajustes').tap();
  // By hand: the list is drawn by this app.
  await page.getByLabel('Tiempo máximo seguido').click();
  await page.getByRole('option', { name: 'Sin límite', exact: true }).click();
  await shot(page, 'permissions-custom-phone');
  await page.getByLabel('Sin límites').check();
  expect(await page.getByLabel('Sonido').count()).toBe(0);
  await shot(page, 'permissions-unlimited-phone');
  await page.getByLabel('Sin límites').uncheck();
  expect([await page.getByLabel('Sonido').isChecked(), await page.getByLabel('Vibración').isChecked(), await page.getByLabel(/^Máximo/).inputValue()]).toEqual([true, false, '20']);
  await page.getByLabel('Sin límites').check();
  await page.getByRole('button', { name: 'Crear enlace' }).tap();
  const url = await inviteUrl(page);
  expect([...w.invitations.values()][0].grant).toEqual({ view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: false });
  const guest = await open(PHONE, { user: null, path: new URL(url).pathname });
  await linked(guest);
  expect(await modesOf(guest)).toEqual(['Vibración', 'Sonido', 'Electro']);
});

const again = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const failing = (r) => r.fulfill({ status: 500, json: { error: 'internal_error' } });

it('a pause changes nothing else, also when somebody else lowered the limit meanwhile', async () => {
  const { device } = w.seed();
  const link = { kind: 'guest', name: 'Fiesta', grant: { ...VERA, maxIntensity: 100 }, devices: [device.id] };
  w.invitations.set('AAAA-BBBB-CCCC', link);
  w.integrations.push({ id: 'i1', name: 'Luces', returnsTo: 'app.example', modes: ['vibrate'], userId: 'ada', grants: { [device.id]: { ...VERA, sound: false } } });
  const page = await open(PHONE, { path: '/#/access' });
  const offAndOn = async (name, now) => {
    const flip = page.getByRole('switch', { name });
    await until(() => flip.isEnabled());
    await flip.tap();
    await until(() => now().paused === true);
    await until(async () => (await flip.getAttribute('aria-checked')) === 'false' && (await flip.isEnabled()));
    await flip.tap();
    await until(() => !now().paused);
  };
  await page.getByText('Fiesta').waitFor();
  link.grant = { ...link.grant, maxIntensity: 10 };
  await offAndOn('Fiesta puede usarlo', () => link.grant);
  expect(link.grant).toEqual({ ...VERA, maxIntensity: 10 });

  await page.goto(`${w.origin}/#/access/program/i1`);
  await page.getByRole('switch', { name: 'Luces puede usar Collar' }).waitFor();
  const { grants } = w.integrations[0];
  grants[device.id] = { ...grants[device.id], maxIntensity: 5 };
  await offAndOn('Luces puede usar Collar', () => grants[device.id]);
  expect(grants[device.id]).toEqual({ ...VERA, sound: false, maxIntensity: 5 });
});

it('saves what somebody touched and nothing else over what is there by then', async () => {
  const { space, device } = w.seed();
  const vera = { spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } };
  const link = { kind: 'guest', name: 'Fiesta', grant: { ...VERA }, devices: [device.id] };
  w.members.push(vera);
  w.invitations.set('AAAA-BBBB-CCCC', link);
  const page = await open(PHONE, { path: `/#/access/person/vera/${device.id}` });
  const save = page.getByRole('button', { name: 'Guardar' });
  // Another phone lowers it, and this one hears of it: it shows the new one, and there is nothing to save.
  const level = page.getByLabel(/^Máximo/);
  await until(async () => (await level.inputValue()) === '55');
  vera.grants[device.id] = { ...VERA, maxIntensity: 10 };
  await again(page);
  await until(async () => (await level.inputValue()) === '10');
  expect(await save.count()).toBe(0);
  await page.getByLabel('Sonido').uncheck();
  // And once more without a word.
  vera.grants[device.id] = { ...VERA, maxIntensity: 5, cooldown: 60 };
  await save.tap();
  await page.getByText('Permiso guardado').first().waitFor();
  expect(vera.grants[device.id]).toEqual({ ...VERA, maxIntensity: 5, cooldown: 60, sound: false });
  await page.getByRole('heading', { name: 'Vera', level: 1 }).waitFor();

  await page.goto(`${w.origin}${linkAt('AAAA-BBBB-CCCC')}/general`);
  await page.getByLabel('Sonido').uncheck();
  link.grant = { ...VERA, maxIntensity: 5 };
  await save.tap();
  await until(() => link.grant.sound === false);
  expect(link.grant).toEqual({ ...VERA, maxIntensity: 5, sound: false });
});

it('keeps what somebody is writing when a list does not load, and shows nothing old as if it were true', async () => {
  const { space, device } = w.seed();
  const vera = { spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } };
  w.members.push(vera);
  const page = await open(PHONE, { path: `/#/access/person/vera/${device.id}` });
  const level = page.getByLabel(/^Máximo/);
  await level.fill('10');
  await page.context().route('**/people', failing);
  const failed = page.waitForResponse((r) => r.url().endsWith('/people'));
  await again(page);
  await failed;
  await page.waitForTimeout(200);
  expect(await level.inputValue()).toBe('10');
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await page.getByRole('alert').waitFor();
  expect(vera.grants[device.id]).toEqual(VERA);
  await page.goto(`${w.origin}/#/access/person/vera`);
  await page.getByText('La lista no ha cargado.').waitFor();
  expect(await page.getByRole('switch').count()).toBe(0);
  await page.context().unroute('**/people');
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  await page.getByRole('switch', { name: 'Vera puede usar Collar' }).waitFor();
});

it('says when what uses a device did not load, and an old answer does not undo a newer one', async () => {
  const { device } = w.seed();
  const link = { kind: 'key', name: 'Bot', grant: { ...VERA }, devices: [device.id] };
  w.invitations.set('AAAA-BBBB-CCCC', link);
  const page = await open(PHONE);
  await linked(page);
  await page.context().route('**/people', failing);
  await page.goto(`${w.origin}/#/access/integrations`);
  await page.getByText('La lista no ha cargado.').waitFor();
  await shot(page, 'integrations-not-loaded-phone');
  await page.context().unroute('**/people');
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  const flip = page.getByRole('switch', { name: 'Bot puede usarlo' });
  await flip.waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);

  let late;
  await page.route('**/invitations', async (route) => {
    if (late) return route.fallback();
    const response = await route.fetch();
    late = { over: new Promise((done) => setTimeout(done, 1000)).then(() => route.fulfill({ response })) };
  });
  await again(page);
  await until(() => late);
  await flip.tap();
  await until(async () => (await flip.getAttribute('aria-checked')) === 'false' && (await flip.isEnabled()));
  await late.over;
  await page.waitForTimeout(300);
  expect([link.grant.paused, await flip.getAttribute('aria-checked')]).toEqual([true, 'false']);
});

it('a webhook has a switch of its own, and pausing everyone counts it', async () => {
  const { space, device } = w.seed();
  const hook = { spaceId: space.id, userId: 'webhook:h1', name: 'Donaciones', grants: { [device.id]: VERA } };
  w.members.push(hook);
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByText('Nadie todavía').waitFor();
  await page.getByRole('button', { name: 'Pausar a todos' }).waitFor();
  await page.goto(`${w.origin}/#/access/integrations`);
  const flip = page.getByRole('switch', { name: 'Donaciones puede usarlo' });
  await flip.tap();
  await page.locator('.row.off', { hasText: 'Donaciones' }).getByText('En pausa · Vibración y sonido, hasta 55 %').waitFor({ state: 'attached' });
  expect(hook.grants[device.id]).toEqual({ ...VERA, paused: true });
  await until(() => flip.isEnabled());
  await flip.tap();
  await until(() => !hook.grants[device.id].paused);
  expect(hook.grants[device.id]).toEqual(VERA);
});

it('a device says everyone who may use it, a public link too, and when all of them are paused', async () => {
  const { space, device } = w.seed();
  w.lend(space, 'vera', { [device.id]: VERA });
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: { ...VERA, shock: true, maxIntensity: 100 }, devices: [device.id] });
  const page = await open(PHONE, { path: `/#/devices/${device.id}` });
  const who = page.getByRole('link', { name: /^Personas/ });
  await who.getByText('Vera, Fiesta', { exact: true }).waitFor();
  device.paused = true;
  await again(page);
  await who.getByText('En pausa · Vera, Fiesta').waitFor();
});

it('a row with a switch turns without opening, and opens from anywhere else on it', async () => {
  const { space, device } = w.seed();
  w.members.push({ spaceId: space.id, userId: 'vera', name: 'Vera', grants: { [device.id]: VERA } });
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: { ...VERA }, devices: [device.id] });
  w.lend(space, 'eva');
  w.invitations.set('DDDD-EEEE-FFFF', { kind: 'member', name: 'Leo', grant: { ...VERA }, devices: [device.id] });
  const page = await open(PHONE, { path: '/#/access' });
  const row = (name) => page.locator('.row', { hasText: name });
  await row('Fiesta').getByRole('switch').tap();
  await until(() => w.invitations.get('AAAA-BBBB-CCCC').grant.paused === true);
  await row('Fiesta').and(page.locator('.off')).waitFor();
  expect(page.url()).toBe(`${w.origin}/#/access`);
  // Only what opens as a whole has an arrow. Nobody used this link yet, so it has no switch either.
  expect(await Promise.all(['Eva', 'Vera', 'Fiesta'].map((name) => row(name).locator('.arrow').count()))).toEqual([1, 0, 0]);
  expect([await row('Leo').locator('.arrow').count(), await row('Leo').getByRole('switch').count()]).toEqual([0, 0]);
  const box = await row('Fiesta').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('heading', { name: 'Fiesta', level: 1 }).waitFor();

  await page.goto(`${w.origin}/#/access/person/vera`);
  await row('Collar').getByRole('switch').tap();
  await until(() => w.members.find((m) => m.userId === 'vera').grants[device.id].paused === true);
  expect(page.url()).toBe(`${w.origin}/#/access/person/vera`);
  await row('Collar').getByText('Collar', { exact: true }).tap();
  await page.getByRole('heading', { name: 'Collar', level: 1 }).waitFor();
});
