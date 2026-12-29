// A hub with OpenShock that gets this server as its own: its Wi-Fi network over USB, and its devices. The hub is the stand-in behind
// the port, and it calls the server by itself.
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, choose, fits, linked, open, optionsOf, shot, stamp, told, until, usbHub, w } from './harness.mjs';

const BRIDGE = 'ConCurrent Bridge';
const SSID = 'Casa ñ', PASSWORD = 'contraseña "1"';
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const link = (page, name) => page.getByRole('link', { name, exact: typeof name === 'string' });
const through = async (page, ...names) => {
  for (const name of names) await link(page, name).click();
};
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
const alert = (page, text) => page.getByRole('alert').getByText(text).waitFor();
const network = (page) => page.getByLabel('Red Wi-Fi');
const password = (page) => page.getByLabel('Contraseña');
const type = async (page, ssid = SSID, secret = PASSWORD) => {
  await network(page).fill(ssid);
  await password(page).fill(secret);
  await button(page, 'Conectar').click();
};
const computer = (options = DESKTOP, { hub, ...rest } = {}) => open(options, { path: '/#/devices/add/openshock', init: usbHub({ firmware: 'openshock', ...hub }), ...rest });
const hubs = () => w.connections.filter((c) => c.hub);
const settings = (page) => page.evaluate(() => window.__settings);
const vibrates = () => w.hits('POST', /commands$/).map((r) => r.body);
const pair = async (page) => {
  await button(page, 'Emparejar').click();
  await page.getByRole('heading', { name: '¿Ha vibrado?', level: 1 }).waitFor({ timeout: 10_000 });
  await button(page, 'Sí').click();
};
/** A minute goes by for the page at once, right after it asked for the hub, so that no request is cut short. The hub has its own time. */
const minute = async (page) => {
  await until(() => page.evaluate(() => !!window.__settings && window.__settled));
  const before = w.hits('GET', /hubs/).length;
  await until(() => w.hits('GET', /hubs/).length > before);
  await page.clock.fastForward(62_000);
};

for (const [size, options] of [['desktop', DESKTOP], ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }], ['phone', { ...PHONE }], ['phone-dark', { ...PHONE, colorScheme: 'dark' }], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`takes a hub and a new shocker from the cable to the Wi-Fi, and its secrets go nowhere else (${size})`, async () => {
    const page = await computer(options);
    const said = [];
    page.on('console', (message) => said.push(message.text()));
    await heading(page, 'OpenShock');
    await expect.poll(() => page.locator('.under .rows a').allInnerTexts()).toEqual([BRIDGE, 'USB', 'OpenShock.app', 'Otro servidor']);
    await fits(page);
    await shot(page, `hub-ways-${size}`);
    await through(page, BRIDGE);
    await network(page).waitFor();
    await heading(page, BRIDGE);
    await fits(page);
    await shot(page, `hub-network-${size}`);
    expect(hubs()).toEqual([]);
    await type(page);
    await button(page, 'Conectando…').waitFor();
    await shot(page, `hub-joining-${size}`);
    await page.getByLabel('Nombre').waitFor();
    await heading(page, 'Next');
    await link(page, BRIDGE).waitFor();
    const [hub] = hubs();
    const { secret } = w.hubs.get(hub.id);
    // What it had stays, and what it is told besides is the network and this server.
    expect(await settings(page)).toEqual({
      rf: { txPin: 15, keepAliveEnabled: false },
      estop: { enabled: true, gpioPin: 13 },
      wifi: { hostname: 'Mi hub', credentials: [{ id: 1, ssid: SSID, password: PASSWORD }] },
      backend: { domain: new URL(w.origin).host, authToken: secret },
    });
    // The ones that print a password are never asked.
    expect([...new Set(await page.evaluate(() => window.__asked))].sort()).toEqual(['$estop enabled', '$estop pin', '$hostname', '$jsonconfig', '$keepalive', '$rftxpin']);
    expect(w.devices).toEqual([]);
    await page.getByLabel('Nombre').fill('Tobillo');
    await fits(page);
    await shot(page, `hub-device-${size}`);
    await button(page, 'Añadir').click();
    await heading(page, 'Emparejar Tobillo');
    await shot(page, `hub-pair-${size}`);
    expect(vibrates()).toEqual([]);
    // Pairing takes seconds, so the others say a number.
    const pairs = size === 'desktop' || size === 'phone';
    if (pairs) await pair(page);
    else {
      await button(page, 'Escribir el número').click();
      await page.getByLabel('Número').fill('7');
      await button(page, 'Guardar').click();
    }
    await linked(page);
    expect(w.devices).toMatchObject([{ name: 'Tobillo', kind: 'openshock', radio: { model: 'caixianlin' } }]);
    expect(hub.deviceIds).toEqual([w.devices[0].id]);
    expect([w.keys, vibrates().length]).toEqual([[], pairs ? 2 : 0]);
    // Nothing of it went over the cable, which is not in use any more.
    expect(await told(page)).toEqual([]);
    await until(() => page.evaluate(() => !window.__isOpen()));

    const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href, document.documentElement.outerHTML]));
    const all = kept + said.join() + JSON.stringify(w.requests);
    for (const one of [secret, PASSWORD, JSON.stringify(PASSWORD).slice(1, -1), 'contrase', SSID, 'hunter2']) expect(all).not.toContain(one);
    // The steps are over, and going back does not open them again.
    expect(await page.evaluate(() => navigation.entries().slice(0, navigation.currentEntry.index + 1).filter(({ url }) => url.includes('add')).length)).toBe(0);
  });

it('gives the Wi-Fi of its hub to a device that has it on USB, which goes on', async () => {
  const { device } = w.seed({ kind: 'openshock', linked: false });
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection/add` });
  await through(page, 'USB');
  await button(page, 'Activar USB').click();
  await pair(page);
  await linked(page);
  const [{ shocker, model }] = w.keys;
  await page.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await through(page, 'Añadir');
  await expect.poll(() => page.locator('.under .rows a').allInnerTexts()).toEqual([BRIDGE, 'OpenShock.app', 'Otro servidor']);
  await through(page, BRIDGE);
  await type(page);
  await heading(page, 'Conexión');
  await page.locator('.row', { hasText: 'Wi-Fi' }).getByText('ConCurrent Bridge · Next', { exact: true }).waitFor();
  // The shocker is the same, so nobody pairs it again and the key of this browser stays.
  expect(w.hits('PUT', /link$/).map((r) => r.body.remoteId)).toEqual([`radio:${model}:${shocker}`]);
  expect(w.keys).toMatchObject([{ shocker, model }]);
  await page.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
  await fits(page);
  await shot(page, 'hub-connection-desktop');
  w.order(device.id, { type: 'stop' });
  await until(async () => (await told(page)).at(-1)?.line.includes('"type":"stop"'));
});

it('from Add, the devices that are on the USB of this computer are marked', async () => {
  const { device } = w.seed({ kind: 'openshock', linked: false });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' });
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection/add/usb` });
  await button(page, 'Activar USB').click();
  await pair(page);
  await linked(page);
  await page.goto(`${w.origin}/#/devices/add/openshock/hub`);
  await type(page);
  await heading(page, 'Next');
  // The one that has no hub here is not offered.
  await expect.poll(() => page.getByRole('checkbox').evaluateAll((all) => all.map((one) => [one.closest('label').innerText, one.checked]))).toEqual([['Collar', true], ['Nuevo', false]]);
  await shot(page, 'hub-devices-desktop');
  await button(page, 'Conectar').click();
  await heading(page, 'Collar');
  expect(w.devices).toHaveLength(2);
  expect(hubs()[0].deviceIds).toEqual([device.id]);
});

it('says that the password is wrong, keeps what was typed, and goes on with the same hub', async () => {
  const page = await computer(PHONE);
  await through(page, BRIDGE);
  await network(page).waitFor();
  await page.clock.install();
  await type(page, SSID, 'other');
  await minute(page);
  await alert(page, 'El hub no entra en la red. Comprueba el nombre y la contraseña.');
  await fits(page);
  await shot(page, 'hub-wrong-password-phone');
  expect([await network(page).inputValue(), await password(page).inputValue()]).toEqual([SSID, 'other']);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('other');
  const [first] = hubs();
  await password(page).fill(PASSWORD);
  await button(page, 'Conectar').click();
  await page.getByLabel('Nombre').waitFor({ timeout: 10_000 });
  expect(hubs().map(({ id }) => id)).toEqual([first.id]);
  expect(w.hits('PUT', /hubs/)).toHaveLength(2);
});

it('tells a hub that has Wi-Fi and does not reach the server, and one that has its settings stays in the list', async () => {
  const page = await computer(DESKTOP, { hub: { reaches: false } });
  await through(page, BRIDGE);
  await network(page).waitFor();
  await page.clock.install();
  await type(page);
  await minute(page);
  await alert(page, 'El hub tiene Wi-Fi, pero no llega al servidor.');
  await shot(page, 'hub-no-server-desktop');
  await through(page, 'OpenShock');
  await heading(page, 'OpenShock');
  await through(page, BRIDGE);
  await page.getByText('Sin conexión · Sin aparatos').waitFor();
  expect(hubs()).toHaveLength(1);
  await button(page, 'Quitar Next').click();
  // Without any, the first one comes at once.
  await network(page).waitFor();
  expect(hubs()).toEqual([]);
});

it('a hub that did not take its settings is told so, and goes away with whoever leaves', async () => {
  const page = await computer();
  await through(page, BRIDGE);
  await network(page).waitFor();
  await page.evaluate(() => (window.__refuses = true));
  await type(page);
  await alert(page, 'El hub no ha guardado la red.');
  expect(hubs()).toHaveLength(1);
  await through(page, 'OpenShock');
  await until(() => hubs().length === 0);
  await until(() => page.evaluate(() => !window.__isOpen()));
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('concurrent-unfinished')))).toEqual([]);
});

it('a hub that was made in a page that is gone before its settings is taken back on the next visit', async () => {
  const page = await computer();
  await through(page, BRIDGE);
  let made = false;
  await page.route(/\/hubs\//, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await route.fetch();
    made = true;
  });
  await type(page);
  await until(() => made);
  await page.goto(w.origin + '/icon-192.png');
  await page.unroute(/\/hubs\//);
  expect(hubs()).toHaveLength(1);
  await page.goto(w.origin + '/');
  await until(() => hubs().length === 0);
});

it('whoever leaves while the hub is being told goes on, and the hub has its settings', async () => {
  const page = await computer();
  await through(page, BRIDGE);
  await type(page);
  await until(() => w.hits('PUT', /hubs/).length === 1);
  await until(() => page.evaluate(() => window.__asked.includes('$jsonconfig')));
  await through(page, 'OpenShock');
  await until(() => page.evaluate(() => !window.__isOpen()));
  await until(() => [...w.hubs.values()].some(({ online }) => online));
  expect(new URL(page.url()).hash).toBe('#/devices/add/openshock');
  expect([hubs().length, w.devices]).toEqual([1, []]);
});

for (const [size, options] of [['phone', PHONE], ['desktop-dark', { ...DESKTOP, colorScheme: 'dark' }]])
  it(`puts a second shocker on a hub that is there, without a cable (${size})`, async () => {
    const { space, device } = w.seed({ kind: 'openshock', linked: false });
    const hub = w.hubOf(space, { [device.id]: { shocker: 12345, model: 'caixianlin' } });
    w.hubOf(space, {}, { label: 'Next 2', online: false });
    const page = await computer(options);
    await through(page, BRIDGE);
    await page.getByText('Conectado · Collar').waitFor();
    await page.getByText('Sin conexión · Sin aparatos').waitFor();
    // One that a device uses cannot be removed here.
    expect(await button(page, /^Quitar/).count()).toBe(1);
    await fits(page);
    await shot(page, `hub-list-${size}`);
    await through(page, /^Next Conectado/);
    await page.getByLabel('Nombre').fill('Banda');
    await button(page, 'Añadir').click();
    await heading(page, 'Emparejar Banda');
    await pair(page);
    await linked(page);
    expect(hub.deviceIds).toHaveLength(2);
    expect(w.devices[1].radio.shocker).not.toBe(12345);
    expect(await page.evaluate(() => [window.__isOpen(), window.__filters])).toEqual([false, undefined]);
  });

it('a device on a hub gets USB too, with the shocker that the hub says', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  w.hubOf(space, { [device.id]: { shocker: 12345, model: 'petrainer' } });
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection` });
  await through(page, 'Añadir');
  await page.locator('.row [role="status"]', { hasText: 'Conectado' }).waitFor();
  expect(w.keys).toMatchObject([{ shocker: 12345, model: 'petrainer' }]);
  expect(vibrates()).toEqual([]);
});

it('a new device that could not be put on the hub waits for another try, and goes with whoever leaves', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  const hub = w.hubOf(space);
  const page = await computer(DESKTOP, { path: `/#/devices/add/openshock/hub/${hub.id}` });
  await page.route('**/link', (route) => route.abort());
  await page.getByLabel('Nombre').fill('Banda');
  for (let n = 1; n <= 2; n++) {
    await button(page, 'Añadir').click();
    await until(() => w.hits('GET', /devices$/).length > n);
    await alert(page, /^Banda: No hay conexión/);
  }
  expect(w.devices).toHaveLength(2);
  await through(page, BRIDGE);
  await until(() => w.devices.length === 1);
  expect([w.devices[0].id, hub.deviceIds]).toEqual([device.id, []]);
});

it('says why a device could not be put on a hub, and tries again with the same number', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  const hub = w.hubOf(space);
  const page = await computer(DESKTOP, { path: '/#/devices' });
  let broken = true;
  await page.route('**/link', (route) => (broken ? route.fulfill({ status: 503, json: { error: 'state_unavailable' } }) : route.fallback()));
  const asked = [];
  page.on('request', (request) => request.url().endsWith('/link') && asked.push(request.postDataJSON().remoteId));
  await page.goto(`${w.origin}/#/devices/${device.id}/connection/add/hub/${hub.id}`);
  await alert(page, /^Collar: El servidor no ha podido/);
  broken = false;
  await button(page, 'Reintentar').click();
  await heading(page, 'Emparejar Collar');
  expect(asked).toHaveLength(2);
  expect(asked[0]).toBe(asked[1]);
});

it('says that a device did not confirm its stop, and puts it on the hub only if somebody wants', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  w.keyOf(device.id, { shocker: 9, model: 'petrainer' });
  const hub = w.hubOf(space);
  w.stopRefused = 'The cable phone did not answer';
  const page = await computer(PHONE, { path: `/#/devices/${device.id}/connection/add/hub/${hub.id}` });
  await alert(page, 'El aparato no ha confirmado la parada. Apágalo o quítatelo antes de seguir.');
  expect(hub.deviceIds).toEqual([]);
  await shot(page, 'hub-unconfirmed-phone');
  await button(page, 'Seguir de todas formas').click();
  await heading(page, 'Conexión');
  expect([hub.deviceIds, device.radio]).toEqual([[device.id], { shocker: 9, model: 'petrainer' }]);
});

it('a device that nobody knows the number of gets one with a hub that is there, and is paired', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  w.hubOf(space);
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection/add/hub` });
  await through(page, /^Next/);
  await heading(page, 'Emparejar Collar');
  await pair(page);
  await linked(page);
  expect(device.radio).toMatchObject({ model: 'caixianlin', shocker: expect.any(Number) });
});

it('pairs over the hub without the D80, and says when the hub is not there', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  const hub = w.hubOf(space, { [device.id]: { shocker: 12345, model: 'petrainer' } });
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection` });
  await through(page, 'Emparejar');
  await button(page, 'Escribir el número').click();
  expect(await optionsOf(page.getByRole('combobox', { name: 'Modelo' }))).toEqual(['CaiXianlin', 'Petrainer', 'Petrainer 998DR', 'WellturnT330']);
  await page.getByLabel('Número').fill('7');
  await choose(page.getByRole('combobox', { name: 'Modelo' }), 'CaiXianlin');
  await button(page, 'Guardar').click();
  await heading(page, 'Conexión');
  expect(device.radio).toEqual({ shocker: 7, model: 'caixianlin' });
  w.hubLeaves(hub.id);
  await through(page, 'Emparejar');
  await button(page, 'Emparejar').click();
  await alert(page, 'El hub no está conectado.');
  await page.goto(w.origin + '/');
  await stamp(page, 'Apagado');
});

it('a D80, which a hub only takes over its cable, is not put on one', async () => {
  const { space, device } = w.seed({ kind: 'openshock', linked: false });
  w.keyOf(device.id, { shocker: 9, model: 'd80' });
  const hub = w.hubOf(space);
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection/add/hub` });
  await alert(page, 'Un D80 solo funciona por USB.');
  await page.goto(`${w.origin}/#/devices/${device.id}/connection/add/hub/${hub.id}`);
  await until(() => new URL(page.url()).hash.endsWith('/hub'));
  expect(w.hits('PUT', /link$/)).toEqual([]);
});

for (const [size, options] of [['desktop', DESKTOP], ['phone-dark', { ...PHONE, colorScheme: 'dark' }]])
  it(`changes the network of the hub of a device (${size})`, async () => {
    const { space, device } = w.seed({ kind: 'openshock', linked: false });
    const hub = w.hubOf(space, { [device.id]: { shocker: 12345, model: 'caixianlin' } }, { label: 'Salón' });
    const before = w.hubs.get(hub.id).secret;
    const page = await computer(options, { path: `/#/devices/${device.id}/connection` });
    await page.locator('.row', { hasText: 'Wi-Fi' }).getByText('ConCurrent Bridge · Salón', { exact: true }).waitFor();
    await fits(page);
    await shot(page, `hub-its-connection-${size}`);
    await through(page, 'Red Wi-Fi');
    await heading(page, BRIDGE);
    await type(page);
    await heading(page, 'Conexión');
    expect(hubs()).toMatchObject([{ id: hub.id, label: 'Salón', deviceIds: [device.id] }]);
    const { secret, online } = w.hubs.get(hub.id);
    expect([(await settings(page)).backend.authToken, secret === before, online]).toEqual([secret, false, true]);
  });

it('says that a hub with PiShock is not for this', async () => {
  const page = await open(DESKTOP, { path: '/#/devices/add/openshock', init: usbHub() });
  await through(page, BRIDGE);
  await alert(page, 'Este hub tiene el firmware de PiShock.');
  await shot(page, 'hub-pishock-desktop');
  expect([await network(page).count(), hubs()]).toEqual([0, []]);
});

it('asks for the port when the hub was never here, and says what the cable does', async () => {
  const page = await computer(DESKTOP);
  await page.evaluate(() => (window.__picksNone = true));
  await through(page, BRIDGE);
  await button(page, 'Conectar').waitFor();
  await heading(page, BRIDGE);
  await page.evaluate(() => (window.__picksNone = false));
  await button(page, 'Conectar').click();
  await network(page).waitFor();
});

it('is on an Android phone only for who has a hub, and not in the demo', async () => {
  const android = { ...PHONE, userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/160.0.0.0 Mobile Safari/537.36' };
  const { space } = w.seed({ kind: 'openshock', linked: false });
  const page = await computer(android);
  await link(page, 'OpenShock.app').waitFor();
  await until(() => w.hits('GET', /connections$/).length > 0);
  await page.waitForTimeout(200);
  expect(await link(page, BRIDGE).count()).toBe(0);
  w.hubOf(space);
  // It comes on top of the others, so none of them is there before it is known.
  let let_go;
  const held = new Promise((resolve) => (let_go = resolve));
  await page.route('**/connections', async (route) => (await held, route.fallback()));
  await page.reload();
  await page.getByText('Cargando…').waitFor();
  expect(await page.locator('.under .rows a').count()).toBe(0);
  let_go();
  await link(page, BRIDGE).waitFor();
  await expect.poll(() => page.locator('.under .rows a').allInnerTexts()).toEqual([BRIDGE, 'OpenShock.app', 'Otro servidor']);
  await through(page, BRIDGE);
  await link(page, /^Next/).waitFor();
  expect(await link(page, 'Otro hub').count()).toBe(0);
  const demo = await computer(DESKTOP, { path: '/?demo#/devices/add/openshock' });
  await link(demo, 'OpenShock.app').waitFor();
  expect(await link(demo, BRIDGE).count()).toBe(0);
});

it('is in English too', async () => {
  const page = await computer({ ...DESKTOP, locale: 'en-GB' });
  await through(page, BRIDGE);
  await page.getByLabel('Wi-Fi network').fill(SSID);
  await page.getByLabel('Password').fill(PASSWORD);
  await shot(page, 'hub-en');
  await button(page, 'Connect').click();
  await page.getByLabel('Name').waitFor();
});
