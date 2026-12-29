// What uses the devices and is not a person: the section of Access that folds, the steps of a key and the screen of a program.
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, linked, open, shot, until, w, lent, fits } from './harness.mjs';
import { goOn, linkAt, unfold } from './people.mjs';

const NARROW = { ...PHONE, viewport: { width: 320, height: 568 } };
const dark = (options) => ({ ...options, colorScheme: 'dark' });
const SIZES = [['390', PHONE], ['320', NARROW], ['1440', DESKTOP], ['390-dark', dark(PHONE)], ['320-dark', dark(NARROW)], ['1440-dark', dark(DESKTOP)]];
const GRANT = lent();
const NONE = { ...GRANT, vibrate: false, maxIntensity: 20 };
const heading = (page, name, level = 1) => page.getByRole('heading', { name, level, exact: true }).waitFor();
const link = (page, name) => page.getByRole('link', { name });
const hash = (page) => new URL(page.url()).hash;
const look = async (page, name) => {
  await fits(page);
  await page.waitForTimeout(250);
  await shot(page, name);
};
const wholePage = async (page, name) => {
  const size = page.viewportSize();
  await page.setViewportSize({ ...size, height: await page.evaluate(() => document.documentElement.scrollHeight) });
  await look(page, name);
  await page.setViewportSize(size);
};
/** Ada with these devices. */
function world(...names) {
  const { space, device } = w.seed();
  device.name = names[0];
  w.devices = [device, ...names.slice(1).map((name, i) => ({ ...device, id: `d${i + 2}`, name }))];
  w.connections[0].deviceIds = w.devices.map((d) => d.id);
  return { space, ids: w.devices.map((d) => d.id) };
}
const program = (id, name, grants, more) => ({ id, name, returnsTo: 'lights.example', modes: ['vibrate', 'sound'], userId: 'ada', grants, ...more });
const button = (id, deviceId, userId, name) => ({ id, deviceId, userId, name, shot: null, widget: false, notice: false, cable: false, createdAt: '2026-01-01T00:00:00.000Z' });
/** One of each. */
function everything() {
  const { space, ids } = world('Collar', 'Pulsera', 'Tobillera');
  const [a, b, c] = ids;
  w.lend(space, 'vera', { [a]: GRANT, [b]: GRANT });
  w.lend(space, 'webhook:h1', { [b]: GRANT }, { name: 'Donaciones' });
  w.invitations.set('AAAA-BBBB-CCCC', { kind: 'key', name: 'Casa', grant: GRANT, own: { [c]: { ...GRANT, sound: true, maxIntensity: 15 } }, devices: ids });
  w.invitations.set('DDDD-EEEE-FFFF', { kind: 'key', name: 'Bot', grant: { ...GRANT, paused: true }, devices: [a] });
  w.integrations.push(program('i1', 'Luces del salón', { [a]: GRANT, [b]: { ...GRANT, sound: true, maxIntensity: 15 }, [c]: { ...GRANT, paused: true } }));
  w.integrations.push(program('i2', 'Asistente', { [a]: GRANT }, { mcp: true, userId: 'vera', returnsTo: null }));
  w.keys.push(button('k1', a, 'ada', 'iPhone · Electro 20 % · 1 s'), button('k2', b, 'vera', 'iPhone · Parar'));
  // What a phone has for itself is not here.
  w.keys.push({ ...button('k3', b, 'vera', 'Widget · hasta 12 %'), widget: true }, { ...button('k4', a, 'ada', 'Notificación de Android'), notice: true });
  return { space, ids };
}

for (const [size, options] of SIZES)
  it(`has everything that is not a person, folded and by kind (${size})`, async () => {
    everything();
    const page = await open(options, { path: '/#/access' });
    const fold = page.getByRole('button', { name: 'Integraciones 7', exact: true });
    await fold.waitFor();
    expect(await fold.getAttribute('aria-expanded')).toBe('false');
    expect(await page.getByRole('heading', { level: 2 }).allInnerTexts()).toEqual(['Personas', expect.stringMatching(/^Integraciones\s*7$/)]);
    expect(await page.getByRole('link', { name: /Casa|Luces|Crear clave/ }).count()).toBe(0);
    await wholePage(page, `access-folded-${size}`);
    await fold.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Integraciones', exact: true, expanded: true }).waitFor();
    expect(await page.getByRole('heading', { level: 3 }).allInnerTexts()).toEqual(['Claves de API', 'OAuth', 'MCP', 'Webhooks', 'Botones']);
    // One row for a program, whatever the devices that it reaches.
    expect(await page.getByText('Luces del salón').count()).toBe(1);
    await link(page, 'Luces del salón Collar y Pulsera · En pausa: Tobillera').waitFor();
    await link(page, 'Asistente De Vera · Collar').waitFor();
    await wholePage(page, `access-open-${size}`);
    // This browser remembers it.
    await page.reload();
    await link(page, /^Casa/).click();
    await heading(page, 'Casa');
    await look(page, `key-${size}`);
    await link(page, 'Acceso').click();
    await link(page, /^Luces/).click();
    await heading(page, 'Luces del salón');
    await look(page, `program-${size}`);
    await page.goBack();
    await page.getByRole('button', { name: 'Integraciones', exact: true, expanded: true }).press('Space');
    await fold.waitFor();
    await page.reload();
    await fold.waitFor();
    expect(await fold.getAttribute('aria-expanded')).toBe('false');
  });

it('stays folded for whoever folds it as soon as it is there', async () => {
  everything();
  const page = await open(PHONE, { path: '/#/access' });
  await page.getByRole('button', { name: 'Integraciones 7', exact: true }).click();
  // Faster than any finger: in the same moment that it is drawn, open as they had left it.
  await page.context().addInitScript(() =>
    new MutationObserver((_, all) => {
      const fold = document.querySelector('.fold[aria-expanded="true"]');
      if (fold) (all.disconnect(), fold.click());
    }).observe(document, { subtree: true, childList: true, attributes: true }),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Integraciones 7', exact: true }).waitFor();
});

it('starts folded while there is nothing in it, also for whoever left it open', async () => {
  world('Collar');
  const page = await open(PHONE, { path: '/#/access', init: "localStorage.setItem('concurrent-integrations', '1')" });
  await page.getByRole('button', { name: 'Integraciones 0', exact: true, expanded: false }).waitFor();
  await unfold(page);
  await link(page, 'Crear clave').waitFor();
  expect(await page.getByRole('heading', { level: 3 }).count()).toBe(0);
});

for (const [size, options] of SIZES)
  it(`makes a key for some of the devices, with another permission on one (${size})`, async () => {
    const { ids } = world('Collar', 'Pulsera', 'Tobillera', 'Banda');
    const page = await open(options, { path: '/#/access' });
    await unfold(page);
    await link(page, 'Crear clave').click();
    await heading(page, 'Nueva clave');
    for (const name of ['Collar', 'Pulsera', 'Tobillera']) await page.getByLabel(name).check();
    await look(page, `create-1-devices-${size}`);
    await goOn(page);
    await heading(page, 'Nombre');
    await page.getByLabel('Nombre de la clave').fill('Casa');
    await look(page, `create-2-name-${size}`);
    await goOn(page);
    await page.getByLabel('Vibración').check();
    await look(page, `create-3-permissions-${size}`);
    await link(page, /^Por aparato/).click();
    await look(page, `create-4-by-device-${size}`);
    await link(page, /^Pulsera/).click();
    await page.getByLabel('Usar los generales').uncheck();
    await page.getByLabel('Sonido').check();
    await page.getByRole('button', { name: 'Guardar' }).click();
    await heading(page, 'Por aparato');
    await link(page, 'Permisos').click();
    await page.getByRole('button', { name: 'Crear clave' }).click();
    await heading(page, 'Casa');
    const [[code, made]] = w.invitations;
    expect(made).toMatchObject({ kind: 'key', name: 'Casa', devices: ids.slice(0, 3), grant: { ...NONE, vibrate: true }, own: { [ids[1]]: { ...NONE, vibrate: true, sound: true } } });
    expect(await page.getByLabel('Clave', { exact: true }).inputValue()).toBe('cc_sk_' + code);
    expect(hash(page)).toBe(linkAt(code).slice(1));
    await page.goBack();
    await link(page, 'Casa Collar, Pulsera y Tobillera').waitFor();
  });

it('a key is of one space, so its devices are too', async () => {
  world('Collar', 'Pulsera');
  w.spaces.push({ id: 's2', name: 'Otro', ownerId: 'ada' });
  w.members.push({ ...w.members[0], spaceId: 's2' });
  w.devices.push({ ...w.devices[0], id: 'other', name: 'Banda', spaceId: 's2' });
  const page = await open(PHONE, { path: '/#/access/key' });
  await page.getByLabel('Banda').check();
  expect([await page.getByLabel('Collar').isDisabled(), await page.getByLabel('Pulsera').isDisabled()]).toEqual([true, true]);
  await goOn(page);
  await goOn(page);
  await page.getByRole('button', { name: 'Crear clave' }).click();
  await heading(page, 'Clave de API');
  expect([...w.invitations.values()]).toMatchObject([{ kind: 'key', devices: ['other'] }]);
  expect(w.hits('POST', /\/invitations$/).map(({ path }) => path)).toEqual(['/api/v1/spaces/s2/invitations']);
});

it('a program has its permission on each device, a switch, and only the modes it asked for', async () => {
  const { ids } = everything();
  const [a, b, c] = ids;
  const page = await open(PHONE, { path: '/#/access/program/i1' });
  await heading(page, 'Luces del salón');
  await page.getByText('lights.example', { exact: true }).waitFor();
  expect(await page.locator('.row strong').allInnerTexts()).toEqual(['Collar', 'Pulsera', 'Tobillera']);
  await page.getByRole('switch', { name: 'Luces del salón puede usar Collar' }).tap();
  await until(() => w.integrations[0].grants[a].paused);
  await link(page, /^Pulsera/).tap();
  await heading(page, 'Pulsera');
  expect(await page.getByLabel('Electro').count()).toBe(0);
  // Somebody lowers it meanwhile, and only what is touched here changes.
  w.integrations[0].grants[b].maxIntensity = 5;
  await page.getByLabel('Sonido').uncheck();
  await page.getByRole('button', { name: 'Guardar' }).tap();
  await heading(page, 'Luces del salón');
  expect(w.integrations[0].grants).toEqual({ [a]: { ...GRANT, paused: true }, [b]: { ...GRANT, maxIntensity: 5 }, [c]: { ...GRANT, paused: true } });
  await page.getByRole('button', { name: 'Quitar acceso' }).tap();
  await page.getByRole('button', { name: 'Quitar', exact: true }).tap();
  await page.getByText('Acceso quitado').first().waitFor();
  await heading(page, 'Acceso');
  expect(w.integrations.map((i) => i.id)).toEqual(['i2']);
  // Who authorised it, when it was somebody else.
  await page.goto(`${w.origin}/#/access/program/i2`);
  await page.getByText('Un programa en un equipo · La autorizó Vera').waitFor();
  // One that is not there any more.
  await page.goto(`${w.origin}/#/access/program/i1`);
  await heading(page, 'Acceso');
  expect(hash(page)).toBe('#/access');
});

it('says when a program did not load', async () => {
  everything();
  const page = await open(PHONE);
  await linked(page);
  await page.context().route('**/integrations', (route) => route.fulfill({ status: 500, json: { error: 'internal_error' } }));
  await page.goto(`${w.origin}/#/access/program/i1`);
  await page.getByText('La lista no ha cargado.').waitFor();
  await page.context().unroute('**/integrations');
  await page.getByRole('button', { name: 'Reintentar' }).tap();
  await heading(page, 'Luces del salón');
});

it('somebody who only uses a device of another person has what is theirs there, to take it back', async () => {
  const { ids } = everything();
  const page = await open(PHONE, { user: 'vera', path: '/#/access' });
  await heading(page, 'Compartido contigo', 2);
  await unfold(page, 'Integraciones 2');
  expect(await page.getByRole('heading', { level: 3 }).allInnerTexts()).toEqual(['MCP', 'Botones']);
  expect(await page.getByText(/Crear clave|OpenAPI|Luces|Electro|Widget/).count()).toBe(0);
  await page.getByText(/^Pulsera de /).waitFor();
  await look(page, 'guest-390');
  await page.getByRole('button', { name: 'Quitar iPhone · Parar' }).tap();
  await until(() => w.keys.map(({ id }) => id).join() === 'k1,k3,k4');
  await link(page, /^Asistente/).tap();
  await heading(page, 'Asistente');
  // What it may do is for the owner of the device to change.
  expect([await page.getByRole('switch').count(), await link(page, /^Collar/).count()]).toEqual([0, 0]);
  await look(page, 'guest-program-390');
  await page.goto(`${w.origin}/#/access/program/i2/${ids[0]}`);
  await heading(page, 'Asistente');
  expect(await page.getByLabel('Vibración').count()).toBe(0);
  await page.getByRole('button', { name: 'Quitar acceso' }).tap();
  await page.getByRole('button', { name: 'Quitar', exact: true }).tap();
  await until(() => w.integrations.map(({ id }) => id).join() === 'i1');
  await heading(page, 'Acceso');
  await page.getByRole('button', { name: /^Integraciones/ }).waitFor({ state: 'detached' });
  expect(w.requests.filter((r) => /\/(people|invitations|members)$/.test(r.path))).toEqual([]);
});

it('the addresses from when it was of one device lead here', async () => {
  const { ids } = everything();
  const page = await open(PHONE, { path: `/#/devices/${ids[0]}/advanced` });
  await link(page, /^Casa/).waitFor();
  expect(hash(page)).toBe('#/access/integrations');
  await page.goto(`${w.origin}/#/devices/${ids[0]}/advanced/key/permissions`);
  await heading(page, 'Nueva clave');
  expect(hash(page)).toBe('#/access/key');
});
