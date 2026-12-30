import { expect, it } from 'vitest';
import { PHONE, DESKTOP, w, open, shot, linked, until, holding, last, twice } from './harness.mjs';


const link = (page, name) => page.getByRole('link', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
/** From one screen to the next. */
const through = async (page, ...names) => {
  for (const name of names) await link(page, name).click();
};
const kept = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
const openshock = [
  { remoteId: '11111111-2222-4333-8444-555555555555', name: 'Pata', shared: false, problem: null, number: 12345 },
  { remoteId: '11111111-2222-4333-8444-666666666666', name: 'Banda (Inés)', shared: true, problem: null, number: null },
];

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP]]) {
  it(`takes an empty account to its first touch, resuming after every reload (${size})`, async () => {
    const page = await open(options);
    await page.getByText('¿Qué vas a controlar?').waitFor();
    await shot(page, `0-welcome-${size}`);
    await through(page, 'Añadir un aparato');
    await heading(page, 'Añadir');
    await page.reload();
    await heading(page, 'Añadir');
    await shot(page, `1-add-${size}`);
    await through(page, 'PiShock', 'Wi-Fi');
    await heading(page, 'Wi-Fi');
    await page.reload();
    await page.getByLabel('Usuario').fill('ada');
    await page.getByLabel('Clave de API').fill('some-key');
    await shot(page, `2-account-pishock-${size}`);
    w.providerError = 'PiShock authentication failed (HTTP 401)';
    await button(page, 'Conectar').click();
    await page.getByText('PiShock no reconoce el usuario o la clave.').waitFor();
    await shot(page, `3-wrong-key-${size}`);
    w.providerError = null;
    await button(page, 'Corregir los datos').click();
    await page.getByLabel('Usuario').fill('ada');
    await page.getByLabel('Clave de API').fill('the-right-one');
    await button(page, 'Conectar').click();
    await page.getByRole('button', { name: /^Collar azul/ }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: /^Collar azul/ }).waitFor();
    expect(await page.getByRole('button', { name: /^Viejo/ }).isDisabled()).toBe(true);
    await shot(page, `4-which-${size}`);
    await page.getByRole('button', { name: /^Collar azul/ }).click();
    await heading(page, 'Nombre');
    await page.reload();
    await expect.poll(() => page.getByRole('textbox', { name: 'Nombre' }).inputValue()).toBe('Collar azul');
    expect(await kept(page)).not.toContain('the-right-one');
    // Up to here nothing was made but the account.
    expect(w.devices).toEqual([]);
    await page.getByRole('textbox', { name: 'Nombre' }).fill('Collar');
    await shot(page, `5-name-${size}`);
    await button(page, 'Añadir').click();
    await linked(page);
    await shot(page, `6-control-${size}`);

    expect(w.spaces).toHaveLength(1);
    expect(w.connections).toHaveLength(1);
    expect(w.devices).toMatchObject([{ name: 'Collar', kind: 'pishock' }]);
    expect(w.hits('PUT', /link$/).map((r) => r.body.remoteId)).toEqual(['shocker:1001']);
    expect(await kept(page)).not.toContain('the-right-one');
    for (const r of w.requests) expect(r.url).not.toMatch(/token|bearer|sig/i);
    // The steps are over: going back does not open them again.
    await page.goBack();
    expect(new URL(page.url()).hash).not.toContain('add');
  });
}

it('makes no second device when only the link failed, and none at all for who leaves then', async () => {
  w.shockers = openshock;
  const page = await open();
  await through(page, 'Añadir un aparato', 'OpenShock', 'OpenShock.app');
  await page.getByText('shockers.use').waitFor();
  await shot(page, '2-account-openshock-phone');
  await page.getByLabel('Token de API').fill('token');
  await button(page, 'Conectar').click();
  await page.getByText('Tengo su identificador').click();
  await page.getByLabel('Identificador del aparato').fill('11111111-2222-4333-8444-777777777777');
  await button(page, 'Usar este').click();
  await page.context().route('**/link', (r) => r.abort());
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Pulsera');
  await button(page, 'Añadir').click();
  await page.getByText('No hay conexión con el servidor').waitFor();
  await page.reload();
  await expect.poll(() => page.getByRole('textbox', { name: 'Nombre' }).inputValue()).toBe('Collar');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Pulsera');
  await button(page, 'Añadir').click();
  await page.getByText('No hay conexión con el servidor').waitFor();
  expect(w.devices).toHaveLength(1);
  await through(page, 'Shocker');
  await until(() => w.devices.length === 0);
  await page.context().unroute('**/link');
  await page.getByRole('button', { name: /^Pata/ }).click();
  await button(page, 'Añadir').click();
  await linked(page);
  expect(w.devices).toMatchObject([{ name: 'Pata', kind: 'openshock' }]);
});

it('who leaves while the device is being made stays where they went, and it is not made', async () => {
  const page = await open();
  await through(page, 'Añadir un aparato', 'PiShock', 'Wi-Fi');
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await button(page, 'Conectar').click();
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  let let_go;
  const held = new Promise((resolve) => (let_go = resolve));
  // The server makes it at once, and its answer is late.
  await page.route(/spaces\/[^/]+\/devices$/, async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await expect.poll(() => page.getByRole('textbox', { name: 'Nombre' }).inputValue()).toBe('Collar azul');
  await button(page, 'Añadir').click();
  await until(() => w.devices.length === 1);
  await page.goto(w.origin + '/#/devices/add');
  await heading(page, 'Añadir');
  let_go();
  await until(() => w.devices.length === 0);
  await page.waitForTimeout(200);
  expect(new URL(page.url()).hash).toBe('#/devices/add');
  expect(w.hits('PUT', /link$/)).toEqual([]);
});

it('who leaves while the account is being joined to the new device keeps it', async () => {
  w.seed({ shocker: 5 });
  const page = await open(PHONE, { path: '/#/devices/add/pishock/wifi' });
  await page.getByRole('button', { name: /^Casa/ }).click();
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  await expect.poll(() => page.getByRole('textbox', { name: 'Nombre' }).inputValue()).toBe('Collar azul');
  let let_go, asked = false;
  const held = new Promise((resolve) => (let_go = resolve));
  // PiShock takes its time to say the number of the shocker.
  await page.route(/\/link$/, async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await button(page, 'Añadir').click();
  await until(() => asked);
  await page.goto(w.origin + '/#/devices');
  await heading(page, 'Aparatos');
  await page.waitForTimeout(400);
  let_go();
  await page.getByRole('link', { name: 'Collar azul Wi-Fi' }).waitFor();
  expect(w.hits('DELETE', /./)).toEqual([]);
  expect(w.devices.map((d) => d.name)).toEqual(['Collar', 'Collar azul']);
});

it('leaves nothing behind from any step', async () => {
  const page = await open();
  await through(page, 'Añadir un aparato', 'PiShock', 'Wi-Fi', 'PiShock', 'Añadir', 'OpenShock', 'OpenShock.app', 'OpenShock', 'Otro servidor', 'OpenShock', 'Añadir', 'Invitación');
  await page.getByLabel('Código de invitación').waitFor();
  await through(page, 'Añadir');
  await page.getByRole('button', { name: 'Control', exact: true }).or(link(page, 'Aparatos')).first().click();
  expect([w.spaces, w.devices, w.connections]).toEqual([[], [], []]);
  // With an account, the device is still only made at the end.
  await page.goto(w.origin + '/#/devices/add/pishock/wifi');
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await button(page, 'Conectar').click();
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  await heading(page, 'Nombre');
  await page.goto(w.origin + '/#/');
  await page.getByText('¿Qué vas a controlar?').waitFor();
  expect(w.devices).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /setup|acabar/.test(key)))).toEqual([]);
  // The account that no device uses is where it would be used, and can be removed there.
  await through(page, 'Añadir un aparato', 'PiShock', 'Wi-Fi');
  await page.getByText('Sin aparatos').waitFor();
  await shot(page, 'account-without-devices-phone');
  await button(page, 'Quitar la cuenta PiShock · ada').click();
  await page.getByLabel('Usuario').waitFor();
  expect(w.connections).toEqual([]);
});

it('uses an OpenShock server of their own, and says when there is none at that address', async () => {
  w.shockers = openshock;
  const page = await open(PHONE);
  await through(page, 'Añadir un aparato', 'OpenShock', 'Otro servidor');
  const address = page.getByLabel('Dirección del servidor');
  await page.getByLabel('Token de API').fill('my-token');
  for (const wrong of ['http://api.example.com', 'https://192.168.1.4', 'openshock.local']) {
    await address.fill(wrong);
    await button(page, 'Conectar').click();
    await page.getByRole('alert').getByText('Esa dirección no vale. Necesita https y un dominio.').waitFor();
  }
  expect(w.hits('POST', /connections$/)).toEqual([]);
  w.noServer = true;
  await address.fill('api.shock.example/something');
  await button(page, 'Conectar').click();
  await page.getByRole('alert').getByText('En esa dirección no hay un OpenShock.').waitFor();
  await shot(page, 'server-own-phone');
  w.noServer = false;
  await button(page, 'Conectar').click();
  await page.getByRole('button', { name: /^Pata/ }).click();
  await button(page, 'Añadir').click();
  await linked(page);
  expect(w.hits('POST', /connections$/).at(-1).body).toEqual({ label: 'api.shock.example', account: { kind: 'openshock', apiToken: 'my-token', server: 'https://api.shock.example' } });
  await page.goto(`${w.origin}/#/devices/${w.devices[0].id}/connection`);
  await page.locator('.row', { hasText: 'Wi-Fi' }).getByText('api.shock.example').waitFor();
  // Each server has its own accounts.
  await page.goto(`${w.origin}/#/devices/add/openshock/wifi`);
  await page.getByLabel('Token de API').waitFor();
  await page.goto(`${w.origin}/#/devices/add/openshock/server`);
  await page.getByRole('button', { name: /^api\.shock\.example/ }).waitFor();
});

it('adds a second device from Devices with an account already saved', async () => {
  w.seed();
  const page = await open(PHONE, { path: '/#/devices' });
  await page.getByRole('link', { name: /^Collar/ }).waitFor();
  await shot(page, 'devices-phone');
  expect(await page.locator('main a, main button').allInnerTexts()).toEqual([expect.stringMatching(/^Collar/), 'Añadir', 'Opcional']);
  await through(page, 'Añadir', 'PiShock', 'Wi-Fi');
  await page.getByRole('button', { name: /^Casa/ }).click();
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Banda');
  await button(page, 'Añadir').click();
  await linked(page);
  expect(await page.locator('.name').innerText()).toBe('Banda');
  expect(w.connections).toHaveLength(1);
});

it('gives the account to the device that has the same shocker on USB, and makes no other', async () => {
  const { device } = w.seed({ linked: false, usb: true });
  w.keyOf(device.id, { shocker: 1001 });
  const page = await open(PHONE, { path: '/#/devices/add/pishock/wifi' });
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await button(page, 'Conectar').click();
  const row = page.getByRole('button', { name: /^Collar azul/ });
  await row.getByText('Collar · USB').waitFor();
  await shot(page, 'join-account-phone');
  await row.click();
  await heading(page, 'Collar');
  await page.getByRole('link', { name: 'Conexión USB · Wi-Fi' }).waitFor();
  expect(w.devices).toHaveLength(1);
  // It has both now, so the same shocker is not offered again.
  await page.goto(w.origin + '/#/devices/add/pishock/wifi');
  await page.getByRole('button', { name: /^PiShock · ada/ }).click();
  await row.getByText('Ya es Collar').waitFor();
  expect(await row.isDisabled()).toBe(true);
});

it('a server for a device on USB has its shocker chosen, and another one says that the USB goes', async () => {
  const { device } = w.seed({ kind: 'openshock', linked: false, usb: true });
  w.keyOf(device.id, { shocker: 12345 });
  w.shockers = [...openshock, { remoteId: '11111111-2222-4333-8444-888888888888', name: 'Tobillo', shared: false, problem: null, number: 8 }];
  const page = await open(PHONE, { path: `/#/devices/${device.id}/connection` });
  await through(page, 'Añadir', 'OpenShock.app');
  await page.getByLabel('Token de API').fill('token');
  await button(page, 'Conectar').click();
  expect(await page.getByRole('radio', { name: /^Pata/ }).isChecked()).toBe(true);
  await page.getByRole('radio', { name: /^Tobillo.*Quita el USB de Collar/ }).waitFor();
  // Nobody says the number of a shared one, so it cannot be known to be the same.
  await page.getByRole('radio', { name: 'Banda (Inés) Compartido contigo · Quita el USB de Collar' }).waitFor();
  await shot(page, 'server-for-usb-phone');
  await button(page, 'Conectar').click();
  await heading(page, 'Conexión');
  await page.getByText('OpenShock.app').waitFor();
  expect(w.hits('PUT', /link$/).map((r) => r.body.remoteId)).toEqual([openshock[0].remoteId]);
  expect(w.keys).toHaveLength(1);
  // It has both, so all there is to add is the USB of this one.
  expect(await link(page, 'Añadir').getAttribute('href')).toBe(`#/devices/${device.id}/connection/add/usb`);
});

it('a shocker that is another device cannot be given to one that is there, from the list or by hand', async () => {
  const { device } = w.seed({ shocker: 1001 });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', shocker: null });
  w.shockers = [...w.shockers, { remoteId: 'shocker:1003', name: 'Libre', shared: false, problem: null, number: 1003 }];
  const page = await open(PHONE, { path: '/#/devices/cuff/connection/add/wifi' });
  await page.getByRole('button', { name: /^Casa/ }).click();
  const taken = page.getByRole('radio', { name: 'Collar azul Ya es Collar' });
  await taken.waitFor();
  expect(await taken.isDisabled()).toBe(true);
  expect(await button(page, 'Conectar').isDisabled()).toBe(true);
  await page.getByText('Tengo un código para compartir').click();
  const typed = page.getByLabel('Código o número del aparato');
  const form = page.locator('.by-hand');
  await typed.fill('1001');
  await form.getByText('Ya es Collar').waitFor();
  expect(await button(page, 'Usar este').isDisabled()).toBe(true);
  await typed.press('Enter');
  await shot(page, 'shocker-of-another-phone');
  await typed.fill('1003');
  expect(await form.getByText('Ya es').count()).toBe(0);
  await button(page, 'Usar este').click();
  await heading(page, 'Conexión');
  expect(w.hits('PUT', /link$/).map((r) => [r.path.split('/')[4], r.body.remoteId])).toEqual([['cuff', 'shocker:1003']]);
});

it('by hand it says whose a shocker is also when the account does not answer', async () => {
  const { device } = w.seed({ shocker: 1001 });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', shocker: null });
  w.providerError = 'PiShock did not answer';
  const page = await open(PHONE, { path: '/#/devices/cuff/connection/add/wifi' });
  await page.getByRole('button', { name: /^Casa/ }).click();
  await page.getByText('PiShock no responde.').waitFor();
  await page.getByText('Tengo un código para compartir').click();
  await page.getByLabel('Código o número del aparato').fill('1001');
  await page.locator('.by-hand').getByText('Ya es Collar').waitFor();
  expect(await button(page, 'Usar este').isDisabled()).toBe(true);
});

it('by hand it says which device gets the account, when that one has the shocker on USB', async () => {
  const { device } = w.seed({ linked: false, usb: true });
  w.keyOf(device.id, { shocker: 1001 });
  const page = await open(PHONE, { path: '/#/devices/add/pishock/wifi' });
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await button(page, 'Conectar').click();
  await page.getByText('Tengo un código para compartir').click();
  await page.getByLabel('Código o número del aparato').fill('1001');
  await page.locator('.by-hand').getByText('Collar · USB').waitFor();
  await button(page, 'Usar este').click();
  await heading(page, 'Collar');
  expect(w.devices).toHaveLength(1);
});

it('a number typed by hand says that the USB with another one goes, before it does', async () => {
  const { device } = w.seed({ linked: false, usb: true });
  w.keyOf(device.id, { shocker: 420 });
  const page = await open(PHONE, { path: `/#/devices/${device.id}/connection/add/wifi` });
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await button(page, 'Conectar').click();
  await page.getByText('Tengo un código para compartir').click();
  const typed = page.getByLabel('Código o número del aparato');
  const goes = page.locator('.by-hand').getByText('Quita el USB de Collar');
  await typed.fill('420');
  expect(await goes.count()).toBe(0);
  await typed.fill('1001');
  await goes.waitFor();
  await shot(page, 'by-hand-removes-usb-phone');
  expect([w.keys.length, w.hits('PUT', /link$/).length]).toEqual([1, 0]);
  await button(page, 'Usar este').click();
  await heading(page, 'Conexión');
  expect(w.keys).toEqual([]);
});

it('a shocker whose number nobody says takes the USB away, and it is said before, in the list and by hand', async () => {
  const { device } = w.seed({ kind: 'openshock', linked: false, usb: true });
  w.keyOf(device.id, { shocker: 12345 });
  w.shockers = openshock;
  const page = await open(PHONE, { path: `/#/devices/${device.id}/connection/add/wifi` });
  await page.getByLabel('Token de API').fill('token');
  await button(page, 'Conectar').click();
  const shared = page.getByRole('radio', { name: /^Banda.*Quita el USB de Collar$/ });
  await shared.waitFor();
  await page.getByText('Tengo su identificador').click();
  const goes = page.locator('.by-hand').getByText('Quita el USB de Collar');
  const typed = page.getByLabel('Identificador del aparato');
  await typed.fill(openshock[0].remoteId);
  expect(await goes.count()).toBe(0);
  // One of the list, and one that the account does not have.
  for (const id of [openshock[1].remoteId, '11111111-2222-4333-8444-777777777777']) {
    await typed.fill('');
    await goes.waitFor({ state: 'detached' });
    await typed.fill(id);
    await goes.waitFor();
  }
  await shot(page, 'no-number-removes-usb-phone');
  expect(w.keys).toHaveLength(1);
  await shared.check();
  await button(page, 'Conectar').click();
  await heading(page, 'Conexión');
  expect(w.keys).toEqual([]);
});

it('an answer that comes late leaves whoever went to Control there, with their finger down', async () => {
  w.seed();
  const page = await open(PHONE);
  await linked(page);
  /** Holds what the server says until `let_go`, and keeps a finger on Control meanwhile. */
  const late = async (path, method, answer, ask) => {
    let let_go, asked = false;
    const held = new Promise((resolve) => (let_go = resolve));
    await page.route(path, async (route) => {
      if (route.request().method() !== method) return route.fallback();
      const response = answer ?? { response: await route.fetch() };
      asked = true;
      await held;
      await route.fulfill(response);
    });
    await ask();
    await until(() => asked);
    await page.goto(w.origin + '/#/');
    await linked(page);
    w.messages.length = 0;
    const { touch } = await holding(page);
    let_go();
    await page.waitForTimeout(500);
    expect([new URL(page.url()).hash, last()]).toEqual(['#/', 'hold']);
    await touch.up(1);
    await until(() => last() === 'release');
    await page.unroute(path);
  };
  const account = async () => {
    await page.goto(w.origin + '/#/devices/add/pishock/wifi/account');
    await page.getByLabel('Usuario').fill('ada');
    await page.getByLabel('Clave de API').fill('key');
    await button(page, 'Conectar').click();
  };
  const saved = async () => {
    await page.goto(w.origin + '/#/devices/add/pishock/wifi');
    await page.getByRole('button', { name: /^Casa/ }).click();
  };
  await late(/\/connections$/, 'POST', null, account);
  // The account is not there any more.
  await late(/\/shockers$/, 'GET', { status: 404, json: { error: 'not_found' } }, saved);
  // Its details are wrong, and somebody was about to write them again.
  w.providerError = 'PiShock did not answer';
  await late(/\/connections$/, 'GET', null, async () => {
    let first = true;
    // The list of accounts comes at once. The one of the way back does not.
    await page.route(/\/connections$/, (route) => (first && route.request().method() === 'GET' ? ((first = false), route.continue()) : route.fallback()));
    await saved();
    await button(page, 'Corregir los datos').click();
  });
});

it('signs in with Clerk and can sign out before having any device', async () => {
  const out = await open(PHONE, { user: null });
  await out.getByText('Formulario de Clerk').waitFor();
  await shot(out, 'sign-in-phone');
  const page = await open(PHONE);
  await link(page, 'Añadir un aparato').tap();
  await link(page, 'Aparatos').tap();
  await page.getByText('¿Qué vas a controlar?').waitFor();
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
  await page.getByText('Formulario de Clerk').waitFor();
});

it('runs the demo only when asked, says so, and calls no API', async () => {
  const page = await open(DESKTOP, { user: null, path: '/?demo' });
  await page.locator('.strip', { hasText: 'Demo.' }).waitFor();
  await shot(page, 'demo-desktop');
  expect(w.requests.filter((r) => /api|config/.test(r.path))).toEqual([]);
});

it('does not delete an account that another device uses when its provider fails', async () => {
  const { space } = w.seed();
  w.providerError = 'PiShock did not answer';
  const page = await open();
  await linked(page);
  await page.locator('.nav button', { hasText: 'Aparatos' }).tap();
  await through(page, 'Añadir', 'PiShock', 'Wi-Fi');
  await page.getByRole('button', { name: /^Casa/ }).tap();
  await page.getByText('PiShock no responde.').waitFor();
  await page.getByRole('button', { name: 'Corregir los datos' }).tap();
  await page.getByRole('button', { name: /^Otra cuenta/ }).waitFor();
  expect(w.connections).toMatchObject([{ spaceId: space.id, label: 'Casa' }]);
});

it('two quick taps make one account and one device, and take one account away', async () => {
  const page = await open(PHONE, { path: '/#/devices/add/pishock/wifi' });
  await page.getByLabel('Usuario').fill('ada');
  await page.getByLabel('Clave de API').fill('key');
  await twice(button(page, 'Conectar'));
  await page.getByRole('button', { name: /^Collar azul/ }).click();
  await expect.poll(() => page.getByRole('textbox', { name: 'Nombre' }).inputValue()).toBe('Collar azul');
  await twice(button(page, 'Añadir'));
  await linked(page);
  expect([w.connections.length, w.devices.length, w.hits('PUT', /link$/).length]).toEqual([1, 1, 1]);

  w.connections.push({ ...w.connections[0], id: 'c2', label: 'Otra', deviceIds: [] });
  await page.goto(w.origin + '/#/devices/add/pishock/wifi');
  await twice(page.getByRole('button', { name: 'Quitar la cuenta Otra' }));
  await page.getByText('Hecho').first().waitFor();
  await page.waitForTimeout(200);
  expect(w.hits('DELETE', /connections/)).toHaveLength(1);
});

it('two quick taps give a device that is there one account', async () => {
  const { device } = w.seed({ linked: false });
  w.connections.push({ id: 'c1', spaceId: device.spaceId, kind: 'pishock', label: 'Casa', createdAt: new Date().toISOString(), deviceIds: [] });
  const page = await open(DESKTOP, { path: `/#/devices/${device.id}/connection/add/wifi` });
  await page.getByRole('button', { name: /^Casa/ }).click();
  await page.getByRole('radio', { name: /^Collar azul/ }).check();
  await twice(button(page, 'Conectar'));
  await heading(page, 'Conexión');
  expect(w.hits('PUT', /link$/)).toHaveLength(1);
});
