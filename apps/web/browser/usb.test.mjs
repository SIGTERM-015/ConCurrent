// A computer as the relay of the hub on its USB. The hub is a stand-in behind the port that the browser gives.
import { expect, it } from 'vitest';
import { DESKTOP, PHONE, centre, fingers, holds, linked, open, shot, told, until, usbHub, w, stamp, choose, optionsOf, lent, fits, twice } from './harness.mjs';

const vibrate = (id, level, ms = 1000) => `{"cmd":"operate","value":{"id":${id},"op":"vibrate","duration":${ms},"intensity":${level}}}`;
const end = (id) => `{"cmd":"operate","value":{"id":${id},"op":"end","duration":0}}`;
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const link = (page, name) => page.getByRole('link', { name, exact: true });
/** From one screen to the next. */
const through = async (page, ...names) => {
  for (const name of names) await link(page, name).click();
};
const heading = (page, name) => page.getByRole('heading', { name, level: 1 }).waitFor();
/** The USB of this computer, in the connections of a device. */
const state = (page, text) => page.locator('.row [role="status"]', { hasText: text }).waitFor();
const lines = async (page) => (await told(page)).map((m) => m.line);
const cables = () => w.requests.filter((r) => r.method === 'CABLE');
const made = () => w.hits('POST', /\/keys$/).map(({ body: { id: _, ...asked } }) => asked);

async function computer(options = DESKTOP, { hub, path = '/#/devices', ...rest } = {}) {
  const page = await open(options, { path, init: usbHub(hub), ...rest });
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}
/** A device that has no account gets the hub on this computer, and the server reaches it. */
async function setUp(options, more) {
  const { device } = w.seed({ linked: false });
  const page = await computer(options, { path: `/#/devices/${device.id}/connection`, ...more });
  await through(page, 'Añadir', 'USB');
  await button(page, /^Shocker 420/).click();
  await state(page, 'Conectado');
  return { page, device };
}
/** Somebody holds the device from their phone. */
async function hold(user = 'ada') {
  const phone = await open(PHONE, { user });
  await linked(phone);
  const touch = await fingers(phone);
  await touch.down(1, await centre(phone.locator('.touch')));
  await until(() => holds().length > 0);
  return { phone, touch };
}

for (const [size, options] of [['desktop', DESKTOP], ['dark', { ...DESKTOP, colorScheme: 'dark' }], ['narrow', { viewport: { width: 320, height: 640 } }], ['narrow-dark', { viewport: { width: 390, height: 844 }, colorScheme: 'dark' }]])
  it(`puts the hub together with the device that has its number, asks about the other shocker, and relays (${size})`, async () => {
    const { device } = w.seed({ shocker: 420 });
    // Shared by somebody, so its account does not say the number. And one that has another.
    w.devices.push({ ...device, id: 'cuff', name: 'Banda', shocker: null }, { ...device, id: 'other', name: 'Otro', shocker: 999 });
    w.connections[0].deviceIds.push('other');
    const said = [];
    const page = await computer(options);
    page.on('console', (message) => said.push(message.text()));
    await through(page, 'Añadir', 'PiShock', 'USB');
    await heading(page, 'PiShock Next');
    expect(await page.evaluate(() => window.__filters)).toEqual([{ usbVendorId: 0x1a86, usbProductId: 0x7523 }, { usbVendorId: 0x1a86, usbProductId: 0x55d4 }]);
    expect(await page.evaluate(() => window.__signals)).toEqual([{ requestToSend: false }, { dataTerminalReady: false }]);
    const other = page.getByLabel('Shocker 421');
    await other.waitFor();
    expect(made()).toEqual([{ name: 'Chrome en Linux', cable: { shocker: 420 } }]);
    expect(w.keys.map((k) => k.deviceId)).toEqual([device.id]);
    expect(await optionsOf(other)).toEqual(['Banda', 'Nuevo', 'Ninguno']);
    await fits(page);
    await shot(page, `pc-pishock-${size}`);
    await choose(other, 'Banda');
    await button(page, 'Activar USB').click();
    await heading(page, 'Aparatos');
    await page.getByRole('link', { name: /^Banda USB$/ }).waitFor();
    await shot(page, `pc-list-${size}`);
    await page.getByRole('link', { name: /^Collar/ }).click();
    await page.getByRole('link', { name: /^Conexión/ }).click();
    await state(page, 'Conectado');
    await shot(page, `pc-connected-${size}`);
    await fits(page);
    expect(made()).toEqual([{ name: 'Chrome en Linux', cable: { shocker: 420 } }, { name: 'Chrome en Linux', cable: { shocker: 421 } }]);

    const { touch } = await hold();
    await until(async () => (await lines(page)).includes(vibrate(420, 20)));
    await touch.up(1);
    await until(async () => (await lines(page)).at(-1) === end(420));
    await until(() => w.answers.length > 1 && w.answers.every((a) => a.ok));
    expect((await lines(page)).some((line) => line.includes('421'))).toBe(false);

    // What the hub prints has secrets in it. They go nowhere.
    const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
    expect(kept + said.join() + JSON.stringify(w.requests) + JSON.stringify(w.answers)).not.toMatch(/hunter2|pairing-key|"home"/);
  });

it('USB alone is enough: without any account or device, the first one is made with the hub there', async () => {
  const page = await computer(DESKTOP, { path: '/', hub: { shockers: [420] } });
  await page.getByText('¿Qué vas a controlar?').waitFor();
  await through(page, 'Añadir un aparato', 'PiShock', 'USB');
  await heading(page, 'PiShock Next');
  expect([w.devices, w.keys]).toEqual([[], []]);
  expect(await page.getByLabel('Nombre').inputValue()).toBe('Collar');
  await page.getByLabel('Nombre').fill('Pata');
  await shot(page, 'pc-no-account-desktop');
  await button(page, 'Añadir').click();
  await linked(page);
  expect(await page.locator('.name').innerText()).toBe('Pata');
  expect(w.devices).toMatchObject([{ name: 'Pata', kind: 'pishock' }]);
  expect(w.connections).toEqual([]);
  expect(made()).toEqual([{ name: 'Chrome en Linux', cable: { shocker: 420 } }]);
  w.order(w.devices[0].id, { type: 'pulse', mode: 'vibrate', intensity: 5, ms: 1000, at: Date.now() });
  await until(async () => (await lines(page)).includes(vibrate(420, 5)));
});

it('two shockers in one hub are two devices, or only the one that was marked', async () => {
  w.seed({ linked: false });
  w.devices.length = 0;
  const page = await computer();
  await through(page, 'Añadir un aparato', 'PiShock', 'USB');
  await page.getByRole('checkbox', { name: 'Shocker 421' }).waitFor();
  const names = page.getByLabel('Nombre');
  expect(await names.evaluateAll((all) => all.map((one) => one.value))).toEqual(['Collar', 'Collar 2']);
  await names.last().fill('Banda');
  await shot(page, 'pc-two-shockers-desktop');
  await button(page, 'Añadir').click();
  await page.getByRole('link', { name: /^Banda/ }).waitFor();
  const byName = (name) => w.keys.find((k) => k.deviceId === w.devices.find((d) => d.name === name).id).shocker;
  expect([byName('Collar'), byName('Banda')]).toEqual([420, 421]);

  // Another one, later: both are here, so it is only said, and nothing is made.
  await through(page, 'Añadir', 'PiShock', 'USB');
  await heading(page, 'Aparatos');
  expect([w.devices.length, w.keys.length]).toEqual([2, 2]);
});

it('makes only the shockers that were marked', async () => {
  const page = await computer(DESKTOP, { path: '/' });
  await through(page, 'Añadir un aparato', 'PiShock', 'USB');
  await page.getByRole('checkbox', { name: 'Shocker 420' }).uncheck();
  await button(page, 'Añadir').click();
  await linked(page);
  expect(made()).toEqual([{ name: 'Chrome en Linux', cable: { shocker: 421 } }]);
  expect(w.devices).toHaveLength(1);
});

it('a hub that has the shocker of a device of the account gives it USB by itself, also a device that comes later', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer();
  await through(page, 'Añadir', 'PiShock', 'USB');
  await until(() => w.keys.length === 1);
  // The other shocker of the hub is nobody's, and it stays so.
  expect(await page.getByRole('checkbox', { name: 'Shocker 421' }).isChecked()).toBe(false);
  await button(page, 'Listo').click();
  await heading(page, 'Collar');
  await page.getByRole('link', { name: 'Conexión USB · Wi-Fi' }).waitFor();
  expect(w.devices).toHaveLength(1);
  // Later its account says that another device has it.
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', shocker: 421 });
  w.connections[0].deviceIds.push('cuff');
  await page.reload();
  await until(() => w.keys.length === 2);
  expect(w.keys.map((k) => [k.deviceId, k.shocker])).toEqual([[device.id, 420], ['cuff', 421]]);
  await page.getByText('USB · Banda').waitFor();
});

it('does not guess between two devices, and offers none that has another number', async () => {
  const { device } = w.seed({ linked: false });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda' }, { ...device, id: 'other', name: 'Otro', shocker: 999 });
  w.connections.push({ id: 'c1', spaceId: device.spaceId, kind: 'pishock', label: 'Casa', createdAt: new Date().toISOString(), deviceIds: ['other'] });
  const page = await computer(DESKTOP, { hub: { shockers: [420] } });
  await through(page, 'Añadir', 'PiShock', 'USB');
  const list = page.getByLabel('Shocker 420');
  await list.waitFor();
  expect(await optionsOf(list)).toEqual(['Collar', 'Banda', 'Nuevo', 'Ninguno']);
  expect(await button(page, 'Activar USB').isDisabled()).toBe(true);
  await page.waitForTimeout(300);
  expect(made()).toEqual([]);
  await choose(list, 'Banda');
  await button(page, 'Activar USB').click();
  await heading(page, 'Banda');
  expect(w.keys.map((k) => k.deviceId)).toEqual(['cuff']);
});

it('says that the hub is not the one of a device, whose number is another', async () => {
  const { device } = w.seed({ shocker: 999 });
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection` });
  await through(page, 'Añadir');
  await page.getByRole('alert').getByText('Este hub no tiene el shocker 999.').waitFor();
  await shot(page, 'pc-other-hub-desktop');
  expect(made()).toEqual([]);
});

/** What the light of the shocker asks for, and how the page asks whether it worked. */
const pairs = (page, name = '') => page.getByRole('heading', { name: `Emparejar ${name}`.trim(), level: 1 }).waitFor();
/** The shocker answers the order that teaches it with a beep, so the question comes with the next one. */
const asks = (page) => page.getByRole('heading', { name: '¿Ha vibrado?', level: 1 }).waitFor({ timeout: 10_000 });
const vibrated = async (page) => (await lines(page)).filter((line) => line.includes('"type":"vibrate"')).map((line) => JSON.parse(line.slice(line.indexOf('{'))));

for (const [size, options] of [['desktop', DESKTOP], ['dark', { viewport: { width: 390, height: 844 }, colorScheme: 'dark' }], ['320', { viewport: { width: 320, height: 568 } }]])
  it(`a new shocker on a hub with OpenShock needs its name and its button, and no number (${size})`, async () => {
    const page = await computer(options, { hub: { firmware: 'openshock' }, path: '/#/devices/add/openshock' });
    await through(page, 'USB');
    await heading(page, 'OpenShock Next');
    expect(await page.locator('main input').count()).toBe(1);
    await page.getByLabel('Nombre').fill('Tobillo');
    await shot(page, `pc-openshock-new-${size}`);
    await button(page, 'Añadir').click();
    await pairs(page);
    await fits(page);
    await shot(page, `pc-pair-${size}`);
    // Nothing goes to the hub before somebody says that the light blinks.
    expect(await vibrated(page)).toEqual([]);
    await button(page, 'Emparejar').click();
    await button(page, 'Emparejando…').waitFor();
    await shot(page, `pc-emparejando-${size}`);
    await asks(page);
    await shot(page, `pc-vibrated-${size}`);
    // One to learn the number, and another that is felt once its beep is over.
    const tries = w.requests.filter((r) => r.method === 'POST' && /commands$/.test(r.path));
    expect(tries.map((r) => r.body)).toEqual([1, 2].map(() => ({ mode: 'vibrate', intensity: 20, durationMs: 2000 })));
    const [first] = await vibrated(page);
    expect(first).toMatchObject({ model: 'caixianlin', intensity: 20 });
    expect(first.id).toBeGreaterThan(0);
    expect(w.keys).toMatchObject([{ shocker: first.id, model: 'caixianlin' }]);
    await button(page, 'Sí').click();
    await linked(page);
    expect(w.devices).toMatchObject([{ name: 'Tobillo', kind: 'openshock' }]);
    // It is over: the next visit does not ask again.
    await page.reload();
    await linked(page);
    expect(page.url()).not.toContain('pair');
  });

it('two quick taps make one device, one key and one pairing, and its end is the one of a single tap', async () => {
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: '/#/devices/add/openshock' });
  await through(page, 'USB');
  await twice(button(page, 'Añadir'));
  await pairs(page);
  expect([w.devices.length, made().length]).toEqual([1, 1]);
  await twice(button(page, 'Emparejar'));
  await asks(page);
  expect([w.hits('PUT', /radio$/).length, w.hits('POST', /commands$/).length]).toEqual([1, 2]);
  // This one is as fast as a hand can be.
  await button(page, 'Sí').dblclick();
  await linked(page);
  await page.waitForTimeout(300);
  expect(new URL(page.url()).hash).toBe('#/');
});

it('one that did not vibrate is tried again as it was and then as another kind, which stays only if it did', async () => {
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: '/#/devices/add/openshock' });
  await through(page, 'USB');
  await button(page, 'Añadir').click();
  for (let n = 0; n < 3; n++) {
    await pairs(page);
    await button(page, 'Emparejar').click();
    await asks(page);
    if (n < 2) await button(page, 'No').click();
  }
  const all = await vibrated(page);
  // One order may be renewed, so each try counts once.
  expect(all.map(({ model }) => model).filter((model, i, list) => model !== list[i - 1])).toEqual(['caixianlin', 'petrainer998dr']);
  expect(new Set(all.map(({ id }) => id)).size).toBe(1);
  await button(page, 'No').click();
  await pairs(page);
  expect(w.keys).toMatchObject([{ shocker: all[0].id, model: 'caixianlin' }]);
  await button(page, 'Emparejar').click();
  await until(() => w.keys[0].model === 'petrainer');
  await asks(page);
  await button(page, 'Sí').click();
  await linked(page);
  expect(w.keys).toMatchObject([{ shocker: all[0].id, model: 'petrainer' }]);
}, 40_000);

it('whoever leaves in the middle of a pairing leaves the kind that there was, and nothing else is sent', async () => {
  const { device } = w.seed({ linked: false });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: `/#/devices/${device.id}/connection/add` });
  await through(page, 'USB');
  await button(page, 'Activar USB').click();
  await pairs(page, 'Collar');
  for (const n of [0, 1]) {
    await button(page, 'Emparejar').click();
    await asks(page);
    await button(page, 'No').click();
    await pairs(page, 'Collar');
  }
  await button(page, 'Emparejar').click();
  await until(() => w.keys[0].model === 'petrainer998dr' && w.hits('POST', /commands$/).length === 5);
  await through(page, 'Conexión');
  await until(() => w.keys[0].model === 'caixianlin');
  await page.waitForTimeout(4500);
  expect(w.hits('POST', /commands$/)).toHaveLength(5);
}, 40_000);

it('a shocker that has a number already keeps it, and one that is there can be paired again', async () => {
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: '/#/devices/add/openshock' });
  await through(page, 'USB');
  await button(page, 'Añadir').click();
  await pairs(page);
  await button(page, 'Escribir el número').click();
  for (const typed of ['65536', '-1', '1.5']) {
    await page.getByLabel('Número').fill(typed);
    await button(page, 'Guardar').click();
  }
  expect(w.hits('PUT', /radio$/)).toEqual([]);
  await page.getByLabel('Número').fill('31909');
  await shot(page, 'pc-type-number-desktop');
  await button(page, 'Guardar').click();
  await linked(page);
  expect(w.keys).toMatchObject([{ shocker: 31909, model: 'caixianlin' }]);
  const [{ id }] = w.devices;
  w.order(id, { type: 'stop' });
  await until(() => w.answers.length === 1);
  expect((await lines(page)).at(-1)).toBe('$rftransmit {"model":"caixianlin","id":31909,"type":"stop","intensity":0,"durationMs":300}');

  await page.goto(`${w.origin}/#/devices/${id}/connection`);
  await through(page, 'Emparejar');
  await pairs(page);
  await button(page, 'Emparejar').click();
  await asks(page);
  await button(page, 'Sí').click();
  await heading(page, 'Conexión');
  expect((await vibrated(page)).at(-1)).toMatchObject({ id: 31909, model: 'caixianlin' });
});

it('what the account says is not asked, and only the shockers that nobody knows are paired, one after the other', async () => {
  const { device } = w.seed({ kind: 'openshock', radio: { shocker: 12345, model: 'petrainer' } });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', radio: null });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' } });
  await through(page, 'Añadir', 'OpenShock', 'USB');
  await heading(page, 'OpenShock Next');
  // Between two, nobody chooses for them.
  for (const name of [/Collar/, /Banda/, /Nuevo/]) expect(await page.getByRole('checkbox', { name }).isChecked()).toBe(false);
  for (const name of [/Collar/, /Banda/, /Nuevo/]) await page.getByRole('checkbox', { name }).check();
  await page.getByLabel('Nombre').fill('Tobillo');
  await shot(page, 'pc-openshock-desktop');
  await button(page, 'Añadir').click();
  await pairs(page);
  expect(w.keys.find((key) => key.deviceId === device.id)).toMatchObject({ shocker: 12345, model: 'petrainer' });
  for (const name of ['Banda', 'Tobillo']) {
    await pairs(page, name);
    await button(page, 'Emparejar').click();
    await asks(page);
    await button(page, 'Sí').click();
  }
  await linked(page);
  const ids = (await vibrated(page)).map(({ id }) => id);
  expect(new Set(ids).size).toBe(2);
  expect(ids).not.toContain(12345);
});

it('a pairing that does not get to the hub says why, and can be tried again', async () => {
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: '/#/devices/add/openshock' });
  await through(page, 'USB');
  await button(page, 'Añadir').click();
  await pairs(page);
  await page.evaluate(() => window.__plug(false));
  await until(() => w.cables.size === 0);
  await button(page, 'Emparejar').click();
  await page.getByRole('alert').getByText('El USB no está conectado.').waitFor();
  await shot(page, 'pc-pair-without-usb-desktop');
  await page.evaluate(() => window.__plug(true));
  await until(() => w.cables.size === 1);
  await button(page, 'Emparejar').click();
  await asks(page);
});

it('says that the account of a device does not tell which shocker it has, and leaves nothing behind', async () => {
  const { device } = w.seed({ kind: 'openshock' });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: `/#/devices/${device.id}/connection/add` });
  await through(page, 'USB');
  await button(page, 'Activar USB').click();
  await page.getByRole('alert').getByText('Collar: Su cuenta no dice qué shocker es.').waitFor();
  expect(w.keys).toEqual([]);
  expect(w.connections[0].deviceIds).toEqual([device.id]);
});

it('a hub with OpenShock and the only OpenShock there is go together, when the account says its shocker', async () => {
  const { device } = w.seed({ kind: 'openshock', radio: { shocker: 12345, model: 'petrainer' } });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' } });
  await through(page, 'Añadir', 'OpenShock', 'USB');
  await until(() => w.cables.size === 1);
  expect(w.keys).toMatchObject([{ deviceId: device.id, shocker: 12345 }]);
  w.order(device.id, { type: 'stop' });
  await until(() => w.answers.length === 1);
  expect(await lines(page)).toEqual(['$rftransmit {"model":"petrainer","id":12345,"type":"stop","intensity":0,"durationMs":300}']);
});

it('a hub that went from PiShock to OpenShock is still the same device, after one tap', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' } });
  await through(page, 'Añadir', 'OpenShock', 'USB');
  const collar = button(page, /^Collar/);
  await collar.waitFor();
  // The number alone is no proof, so nothing happens by itself. And the account that leads nowhere goes.
  await page.waitForTimeout(300);
  expect([made(), w.hits('PATCH', /devices/), w.hits('DELETE', /link/)]).toEqual([[], [], []]);
  expect(await collar.innerText()).toContain('Quita PiShock');
  await button(page, 'Otro aparato').waitFor();
  await shot(page, 'pc-other-firmware-desktop');
  await collar.click();
  await heading(page, 'Collar');
  await until(() => w.cables.size === 1);
  expect(w.devices).toMatchObject([{ id: device.id, name: 'Collar', kind: 'openshock' }]);
  expect(w.hits('PATCH', /devices/).map((r) => r.body)).toEqual([{ kind: 'openshock' }]);
  expect(w.connections[0].deviceIds).toEqual([]);
  w.order(device.id, { type: 'stop' });
  await until(() => w.answers.length === 1);
  expect(await lines(page)).toEqual(['$rftransmit {"model":"caixianlin","id":420,"type":"stop","intensity":0,"durationMs":300}']);
});

it('a change of firmware that stops after the account went says so, and goes on with the number that it had', async () => {
  const { device } = w.seed({ shocker: 420 });
  // Control is about another one, so nothing tells the page of this one.
  w.devices.unshift({ ...device, id: 'cuff', name: 'Banda', shocker: null });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: `/#/devices/${device.id}/connection` });
  await page.getByText('Casa').waitFor();
  await page.route(`**/devices/${device.id}`, (route) => (route.request().method() === 'PATCH' ? route.abort() : route.fallback()));
  await through(page, 'Añadir');
  const row = button(page, /^Collar/);
  await row.getByText('Shocker 420 · Quita PiShock').waitFor();
  await row.click();
  await page.getByRole('alert').getByText(/^Collar: No hay conexión/).waitFor();
  // The account is gone, so by the time of the error it is not said again that it goes.
  expect(await row.innerText()).toContain('Shocker 420 · PiShock');
  await shot(page, 'pc-firmware-halfway-desktop');
  expect([w.devices.find((d) => d.id === device.id).kind, w.connections[0].deviceIds, w.keys]).toEqual(['pishock', [], []]);
  await link(page, 'Conexión').click();
  await page.getByText('Simulador', { exact: true }).waitFor();
  await page.reload();
  await page.unroute(`**/devices/${device.id}`);
  await page.goto(`${w.origin}/#/devices/${device.id}/connection/add`);
  await through(page, 'USB');
  await row.click();
  await state(page, 'Conectado');
  expect(w.keys).toMatchObject([{ deviceId: device.id, shocker: 420 }]);
});

it('a change of firmware without a network says nothing of an account that may be gone', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: `/#/devices/${device.id}/connection/add` });
  let out = false;
  await page.route('**/api/v1/**', async (route) => {
    if (out) return route.abort();
    if (!/\/link$/.test(route.request().url())) return route.fallback();
    const response = await route.fetch();
    out = true;
    await route.fulfill({ response });
  });
  await through(page, 'USB');
  await button(page, /^Collar/).click();
  await page.getByRole('heading', { name: 'Sin conexión' }).waitFor();
  expect(await page.getByText('Quita PiShock').count()).toBe(0);
  out = false;
  await page.unroute('**/api/v1/**');
  await button(page, 'Reintentar').click();
  await button(page, /^Collar/).getByText('Shocker 420 · PiShock').click();
  await until(() => w.cables.size === 1);
  expect(w.keys).toMatchObject([{ deviceId: device.id, shocker: 420 }]);
});

it('a change of firmware whose key fails keeps the number for the next try', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' }, path: `/#/devices/${device.id}/connection` });
  await page.route('**/keys', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
  await through(page, 'Añadir');
  await button(page, /^Collar/).click();
  await page.getByRole('alert').getByText(/^Collar: No hay conexión/).waitFor();
  expect([w.devices[0].kind, w.connections[0].deviceIds]).toEqual(['openshock', []]);
  await page.unroute('**/keys');
  await page.goto(w.origin + '/#/');
  await page.reload();
  await page.goto(`${w.origin}/#/devices/${device.id}/connection/add`);
  await through(page, 'USB');
  await shot(page, 'pc-firmware-number-desktop');
  await button(page, 'Activar USB').click();
  await state(page, 'Conectado');
  expect(w.keys).toMatchObject([{ deviceId: device.id, shocker: 420 }]);
  w.order(device.id, { type: 'stop' });
  await until(async () => (await lines(page)).at(-1) === '$rftransmit {"model":"caixianlin","id":420,"type":"stop","intensity":0,"durationMs":300}');
  // The key has it from here on.
  expect(await page.evaluate(() => localStorage.getItem('concurrent-shockers'))).toBe(null);
});

it('says so when a device does not confirm its stop on the way to the other firmware, and goes on only if somebody wants', async () => {
  w.seed({ shocker: 420 });
  w.stopRefused = 'PiShock did not answer';
  const page = await computer(DESKTOP, { hub: { firmware: 'openshock' } });
  await through(page, 'Añadir', 'OpenShock', 'USB');
  await button(page, /^Collar/).click();
  await page.getByText('El aparato no ha confirmado la parada. Apágalo o quítatelo antes de seguir.').waitFor();
  expect(w.devices[0].kind).toBe('pishock');
  await button(page, 'Seguir de todas formas').click();
  await until(() => w.keys.length === 1);
  expect(w.devices[0].kind).toBe('openshock');
});

it('relays nothing while the radio of the hub is off, and begins by itself when it is on', async () => {
  const { device } = w.seed({ linked: false });
  const page = await computer(DESKTOP, { hub: { radio: false }, path: `/#/devices/${device.id}/connection` });
  await through(page, 'Añadir', 'USB');
  await button(page, /^Shocker 420/).click();
  await state(page, 'Arrancando');
  await shot(page, 'pc-starting-desktop');
  expect(cables()).toEqual([]);
  await page.evaluate(() => window.__radioOn());
  await state(page, 'Conectado');
  expect(cables().map((r) => r.status)).toEqual([101]);
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 5, ms: 1000, at: Date.now() });
  await until(async () => (await lines(page)).length === 1);
});

it('ends a hold when the hub is unplugged, and goes on without asking when it is back', async () => {
  const { page } = await setUp();
  const { phone, touch } = await hold();
  await until(async () => (await lines(page)).length > 1);
  await page.evaluate(() => window.__plug(false));
  await state(page, 'Sin cable');
  await shot(page, 'pc-no-cable-desktop');
  await stamp(phone, 'Sin USB');
  await phone.locator('.touch[aria-pressed="false"]').waitFor();
  const before = (await lines(page)).length;
  await page.evaluate(() => window.__plug(true));
  await state(page, 'Conectado');
  await linked(phone);
  await phone.waitForTimeout(1000);
  // The finger is still there, and nothing goes on until it lifts and touches again.
  expect((await lines(page)).slice(before).filter((line) => line.includes('vibrate'))).toEqual([]);
  await touch.up(1);
  await touch.down(1, await centre(phone.locator('.touch')));
  await until(async () => (await lines(page)).slice(before).some((line) => line.includes('vibrate')));
  await touch.up(1);
});

for (const [how, leave] of [
  ['closes', (page) => page.close({ runBeforeUnload: true })],
  ['loads again', (page) => page.reload()],
])
  it(`stops the device before anything else when the page ${how} in the middle of a hold`, async () => {
    const { page, device } = await setUp();
    // It only reads what the hub was told. A tab with the app would take the port over.
    const other = await page.context().newPage();
    await other.goto(w.origin + '/icon-192.png');
    const { touch } = await hold();
    await until(async () => (await lines(other)).length > 1);
    await leave(page);
    await until(async () => (await lines(other)).includes(end(420)));
    if (how === 'closes') await until(() => w.cables.size === 0);
    else await until(() => cables().length === 2);
    expect((await lines(other)).filter((line) => line === end(420)).length).toBeGreaterThan(0);
    await touch.up(1);
    expect(w.keys.map((k) => k.deviceId)).toEqual([device.id]);
  });

it('one tab has the port, the others say so, and the next one takes it when that tab closes', async () => {
  const { page, device } = await setUp();
  const second = await page.context().newPage();
  await second.addInitScript(() => (window.__tab = 2));
  await second.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await state(second, 'En otra pestaña');
  await shot(second, 'pc-other-tab-desktop');
  expect(await second.evaluate(() => window.__isOpen())).toBe(false);
  expect(await button(second, 'Conectar').count()).toBe(0);
  await page.close();
  await state(second, 'Conectado');
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 9, ms: 1000, at: Date.now() });
  await until(async () => (await told(second)).at(-1)?.tab === 2);
});

/** All that this browser keeps, but for what the stand-in of the hub writes there. */
const kept = (page) => page.evaluate(() => JSON.stringify([Object.entries(localStorage).filter(([key]) => !key.startsWith('test-')), { ...sessionStorage }]));
/** Whether the server still takes this secret. */
const works = async (key, secret) => (await fetch(`${w.origin}/api/v1/devices/${key.deviceId}`, { headers: { authorization: `Bearer ${secret}` } })).status !== 401;

it('keeps no secret in the browser, and a page that opens again has another one for the same key', async () => {
  const { page, device } = await setUp();
  const [key] = w.keys;
  const { id, secret } = key;
  expect(await kept(page)).toContain(id);
  expect(await kept(page)).not.toContain('ck_');
  await page.reload();
  await state(page, 'Conectado');
  expect(w.keys.map((k) => k.id)).toEqual([id]);
  expect(key.secret).not.toBe(secret);
  expect(await works(key, secret)).toBe(false);
  expect(await kept(page)).not.toContain('ck_');
  // The set-up was one, and the hub does what it is told.
  expect(made()).toHaveLength(1);
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 9, ms: 1000, at: Date.now() });
  await until(async () => (await lines(page)).includes(vibrate(420, 9)));
});

it('a second tab takes neither the relay nor the secret of the first, also in the middle of a hold', async () => {
  const { page, device } = await setUp();
  const { secret } = w.keys[0];
  const { touch } = await hold();
  await until(async () => (await lines(page)).length > 1);
  const second = await page.context().newPage();
  await second.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await state(second, 'En otra pestaña');
  await second.waitForTimeout(500);
  expect([w.keys[0].secret, cables().length, w.hits('POST', /secret$/).length]).toEqual([secret, 1, 0]);
  expect(await lines(page)).not.toContain(end(420));
  await touch.up(1);
  await page.close();
  await state(second, 'Conectado');
  expect(w.keys[0].secret).not.toBe(secret);
});

/** What a browser from before has: the same, with the secret of each key. */
const before = (all) => `localStorage.getItem('test-before') || (localStorage.setItem('test-before', '1'), localStorage.setItem('test-hub-granted', '1'), localStorage.setItem('concurrent-usb', ${JSON.stringify(JSON.stringify(all))}))`;
it('a secret that a browser has from before goes away and ends, and the set-up stays', async () => {
  const { device } = w.seed({ linked: false });
  const old = 'ck_' + 'o'.repeat(43);
  const key = w.keyOf(device.id, { id: 'before', name: 'Chrome en Linux', secret: old, shocker: 420 });
  const theirs = { keys: [{ id: 'k9', device: 'd9', secret: 'ck_' + 'v'.repeat(43), shocker: 7 }], off: [], no: ['d8'] };
  const saved = { ada: { keys: [{ id: 'before', device: device.id, secret: old, shocker: 420 }], off: [], no: ['cuff'] }, vera: theirs };
  // Without the hub on the cable.
  const page = await computer(DESKTOP, { path: `/#/devices/${device.id}/connection`, init: usbHub() + before(saved) });
  await page.evaluate(() => window.__plug(false));
  await until(async () => !(await works(key, old)));
  expect(await kept(page)).not.toContain('ck_');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('concurrent-usb')))).toEqual({
    ada: { keys: [{ id: 'before', device: device.id, shocker: 420 }], off: [], no: ['cuff'] },
    vera: { keys: [{ id: 'k9', device: 'd9', shocker: 7 }], off: [], no: ['d8'] },
  });
  await page.evaluate(() => window.__plug(true));
  await state(page, 'Conectado');
  expect([w.keys.map((k) => k.id), made()]).toEqual([['before'], []]);
});

it('a secret from before goes away also when nobody is signed in', async () => {
  const saved = { ada: { keys: [{ id: 'k9', device: 'd9', secret: 'ck_' + 'v'.repeat(43), shocker: 7 }], off: [], no: [] } };
  const page = await open(DESKTOP, { user: null, init: before(saved) });
  await page.getByText('Formulario de Clerk').waitFor();
  expect(await kept(page)).not.toContain('ck_');
  expect(await kept(page)).toContain('k9');
});

it('a page that cannot get its secret goes on trying, and the hub is there once it does', async () => {
  const { page } = await setUp();
  let tries = 0;
  await page.route('**/secret', (route) => (tries++, route.abort()));
  await page.reload();
  await state(page, 'Sin conexión');
  await until(() => tries > 2);
  expect(w.cables.size).toBe(0);
  await page.unroute('**/secret');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await state(page, 'Conectado');
  expect(w.keys).toHaveLength(1);
});

it('a key that was revoked while the page was closed is forgotten when it opens, also without the hub', async () => {
  const { page, device } = await setUp();
  await page.goto(w.origin + '/icon-192.png');
  w.revoke(w.keys[0]);
  await page.evaluate(() => localStorage.setItem('test-hub-out', '1'));
  await page.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('concurrent-usb')).ada.keys.length === 0));
  await page.getByText('Simulador', { exact: true }).waitFor();
  expect(made()).toHaveLength(1);
});

it('an open page goes on with the secret that it has when the network was away', async () => {
  const { page } = await setUp();
  const { secret } = w.keys[0];
  await page.context().setOffline(true);
  for (const cable of w.cables) cable.ws.terminate();
  await state(page, 'Sin conexión');
  await page.context().setOffline(false);
  await state(page, 'Conectado');
  expect(w.keys[0].secret).toBe(secret);
});

const signOut = async (page) => {
  await button(page, 'Tu cuenta').click();
  await button(page, 'Cerrar sesión').click();
  await page.getByText('Formulario de Clerk').waitFor({ timeout: 10_000 });
};
it('signing out stops the device and ends the keys of this browser, and no other', async () => {
  const { page, device } = await setUp();
  w.keyOf(device.id, { id: 'phone' });
  const { touch } = await hold();
  await until(async () => (await lines(page)).length > 1);
  await signOut(page);
  expect((await lines(page)).at(-1)).toBe(end(420));
  expect(w.keys.map((k) => k.id)).toEqual(['phone']);
  expect(await kept(page)).not.toContain('ck_');
  await touch.up(1);
});

it('signing out without a network goes first, and the keys end the next time that they come', async () => {
  const { page, device } = await setUp();
  const [{ id, secret }] = w.keys;
  await page.route('**/keys/*', () => {});
  const from = Date.now();
  await signOut(page);
  expect(Date.now() - from).toBeLessThan(6000);
  expect(w.keys.map((k) => k.id)).toEqual([id]);
  await page.unroute('**/keys/*');
  await page.evaluate(() => sessionStorage.removeItem('out'));
  await page.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await page.reload();
  await until(() => w.keys.length === 0);
  expect(await works({ deviceId: device.id }, secret)).toBe(false);
});

for (const [firmware, options, called] of [['pishock', { linked: false }, { shocker: 420 }], ['openshock', { linked: false, kind: 'openshock' }, { model: 'caixianlin' }]])
  it(`whoever signs in again turns USB on with one tap, and no shocker is paired again (${firmware})`, async () => {
    const { device } = w.seed(options);
    const page = await computer(DESKTOP, { hub: { firmware, shockers: [420] }, path: `/#/devices/${device.id}/connection/add` });
    await through(page, 'USB');
    if (firmware === 'pishock') await button(page, /^Shocker 420/).click();
    else {
      await button(page, 'Activar USB').click();
      await pairs(page, 'Collar');
      await through(page, 'Conexión');
    }
    await state(page, 'Conectado');
    const { shocker } = w.keys[0];
    await signOut(page);
    expect(w.keys).toEqual([]);
    await page.evaluate(() => sessionStorage.removeItem('out'));
    await page.goto(`${w.origin}/#/devices/${device.id}/connection/add`);
    await page.reload();
    await through(page, 'USB');
    await button(page, firmware === 'pishock' ? /^Shocker 420/ : 'Activar USB').click();
    await state(page, 'Conectado');
    expect(w.keys).toMatchObject([{ deviceId: device.id, shocker, ...called }]);
  });

it('goes on in a tab that nobody looks at, whose timers are slowed down', async () => {
  const { page, device } = await setUp();
  await page.evaluate(() => {
    const slow = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => slow(fn, Math.max(ms ?? 0, 5000), ...rest);
  });
  for (let n = 1; n <= 8; n++) {
    w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: n, ms: 1000, at: Date.now() });
    const sent = Date.now();
    await until(() => w.answers.length === n);
    expect(Date.now() - sent).toBeLessThan(700);
  }
  w.order(device.id, { type: 'stop' });
  await until(() => w.answers.length === 9);
  expect(w.answers.every((a) => a.ok)).toBe(true);
  expect(await lines(page)).toEqual([...[1, 2, 3, 4, 5, 6, 7, 8].map((level) => vibrate(420, level)), end(420)]);
});

it('stops when the server goes, and connects again', async () => {
  const { page, device } = await setUp();
  w.order(device.id, { type: 'pulse', mode: 'vibrate', intensity: 9, ms: 1000, at: Date.now() });
  await until(async () => (await lines(page)).length === 1);
  for (const cable of w.cables) cable.ws.terminate();
  await until(async () => (await lines(page)).at(-1) === end(420));
  await until(() => cables().length === 2);
  await state(page, 'Conectado');
});

it('a key that was revoked elsewhere is forgotten here, and USB does not come back by itself', async () => {
  const { page, device } = await setUp();
  w.revoke(w.keys[0]);
  await page.getByText('Simulador', { exact: true }).waitFor();
  await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('concurrent-usb')).ada.keys.length === 0 && !window.__isOpen()));
  // Not even now that its account says which shocker it is, with the hub on this computer for another device.
  w.devices[0].shocker = 420;
  w.connections.push({ id: 'c1', spaceId: device.spaceId, kind: 'pishock', label: 'Casa', createdAt: new Date().toISOString(), deviceIds: [device.id] });
  w.devices.push({ ...device, id: 'cuff', name: 'Banda', shocker: null });
  await page.goto(`${w.origin}/#/devices/cuff/connection`);
  await page.reload();
  await through(page, 'Añadir', 'USB');
  await button(page, /^Shocker 421/).click();
  await state(page, 'Conectado');
  await page.waitForTimeout(400);
  expect(w.keys.map((k) => k.deviceId)).toEqual(['cuff']);
});

it('removed here, the key is revoked and the port is closed', async () => {
  const { page } = await setUp();
  await button(page, /^Quitar USB de Chrome en Linux/).click();
  await page.getByText('Simulador', { exact: true }).waitFor();
  await until(() => w.keys.length === 0);
  await until(() => page.evaluate(() => !window.__isOpen()));
  expect(await page.evaluate(() => localStorage.getItem('concurrent-usb'))).not.toContain('ck_');
});

it('removed here, the phone that has it too stays in the list, and this browser does not', async () => {
  const { page, device } = await setUp();
  w.keyOf(device.id, { id: 'phone' });
  await page.reload();
  await state(page, 'Conectado');
  const rows = page.locator('.row', { hasText: 'USB' });
  expect(await rows.locator('small').allInnerTexts()).toEqual(['Chrome en Linux · Conectado', 'Pixel 9']);
  await button(page, /^Quitar USB de Chrome en Linux/).click();
  await until(async () => (await rows.count()) === 1);
  expect(await rows.locator('small').innerText()).toBe('Pixel 9');
  await link(page, 'Collar').click();
  await page.getByRole('link', { name: 'Conexión USB sin conexión' }).waitFor();
});

it('takes one tap when the browser forgot the port with the cable, and no other set-up', async () => {
  const { page } = await setUp();
  await page.evaluate(() => (window.__plug(false), localStorage.removeItem('test-hub-granted')));
  await state(page, 'Sin cable');
  await page.evaluate(() => window.__plug(true));
  await page.waitForTimeout(300);
  await state(page, 'Sin cable');
  await button(page, 'Conectar').click();
  await state(page, 'Conectado');
  expect(w.hits('POST', /\/keys$/)).toHaveLength(1);
});

it('a key for the shocker that a device had before is revoked first, and the phone keeps its own', async () => {
  const { page, device } = await setUp();
  const [first] = w.keys;
  w.keyOf(device.id, { id: 'phone' });
  // Its account says another one now.
  w.devices[0].shocker = 421;
  w.connections.push({ id: 'c1', spaceId: device.spaceId, kind: 'pishock', label: 'Casa', createdAt: new Date().toISOString(), deviceIds: [device.id] });
  const before = w.requests.length;
  await page.reload();
  await until(() => made().length === 2);
  await state(page, 'Conectado');
  const calls = w.requests.slice(before).filter((r) => /\/keys/.test(r.path) && !/secret$/.test(r.path) && r.method !== 'GET').map((r) => r.method);
  expect(calls).toEqual(['DELETE', 'POST']);
  expect(made().at(-1).cable).toEqual({ shocker: 421 });
  expect(w.keys.map((k) => k.id)).not.toContain(first.id);
  expect(w.keys.map((k) => k.name)).toEqual(['Pixel 9', 'Chrome en Linux']);
});

it('the only hub that this browser may use already is taken without asking, also after a reload', async () => {
  const page = await computer(DESKTOP, { hub: { granted: true }, path: '/#/devices/add/pishock' });
  // Whoever would be asked would say no.
  await page.evaluate(() => (window.__picksNone = true));
  await through(page, 'USB');
  await heading(page, 'PiShock Next');
  await page.reload();
  await heading(page, 'PiShock Next');
  expect(await page.evaluate(() => window.__filters)).toBe(undefined);
});

it('says that no port was picked by saying nothing, and why one did not open', async () => {
  w.seed({ linked: false });
  const page = await computer(DESKTOP, { path: '/#/devices/add/pishock' });
  await page.evaluate(() => (window.__picksNone = true));
  await through(page, 'USB');
  await button(page, 'Conectar').waitFor();
  await page.waitForTimeout(200);
  expect(await page.getByRole('alert').count()).toBe(0);
  await page.evaluate(() => ((window.__picksNone = false), window.__plug(false)));
  await button(page, 'Conectar').click();
  await page.getByRole('alert').getByText('No se puede abrir el puerto.').waitFor();
  await shot(page, 'pc-port-desktop');
});

it('gives up on what says nothing, which is no hub, and lets it be tried again', async () => {
  w.seed({ linked: false });
  const page = await computer(DESKTOP, { path: '/#/devices/add/pishock' });
  await page.clock.install();
  await page.evaluate(() => (window.__mute = true));
  await through(page, 'USB');
  await page.getByText('Buscando el hub').waitFor();
  await shot(page, 'pc-looking-desktop');
  await page.clock.runFor(33_000);
  await page.getByRole('alert').getByText('El hub no responde.').waitFor();
  await shot(page, 'pc-no-answer-desktop');
  expect(await page.getByText('Sin cable').count()).toBe(0);
  await until(() => page.evaluate(() => !window.__isOpen()));
  await page.evaluate(() => (window.__mute = false));
  await button(page, 'Reintentar').click();
  await heading(page, 'PiShock Next');
});

it('leaves nothing behind, wherever the set-up is left', async () => {
  w.seed({ linked: false });
  w.devices.length = 0;
  const page = await computer();
  const nothing = async () => {
    await until(() => page.evaluate(() => !window.__isOpen()));
    expect([w.devices, w.keys, w.connections]).toEqual([[], [], []]);
  };
  // Before the hub, with the hub there, and with the back button of the browser.
  await page.evaluate(() => (window.__mute = true));
  await through(page, 'Añadir un aparato', 'PiShock', 'USB');
  await page.getByText('Buscando el hub').waitFor();
  await link(page, 'PiShock').click();
  await nothing();
  await page.evaluate(() => (window.__mute = false));
  await through(page, 'USB');
  await heading(page, 'PiShock Next');
  await page.goBack();
  await heading(page, 'PiShock');
  await nothing();

  // Its key cannot be made: the device waits for the next try, and goes away when somebody leaves instead.
  let tries = 0;
  await page.route('**/keys', (route) => (route.request().method() === 'POST' ? (tries++, route.fulfill({ status: 503, json: { error: 'state_unavailable' } })) : route.fallback()));
  await through(page, 'USB');
  await button(page, 'Añadir').click();
  await page.getByRole('alert').getByText(/^Collar: El servidor no ha podido/).waitFor();
  await button(page, 'Añadir').click();
  await until(() => tries === 2);
  await page.getByRole('alert').waitFor();
  expect(w.devices).toHaveLength(1);
  await page.locator('.nav button', { hasText: 'Aparatos' }).or(link(page, 'PiShock')).first().click();
  await until(() => w.devices.length === 0);
  await nothing();
});

/** Leaves the app, as when somebody closes it. What it began is still in this browser. */
const away = (page) => page.goto(w.origin + '/icon-192.png');
/** Asks for a key and goes away before the answer. With `arrives` the server makes it all the same. Gives what was asked. */
async function loseKey(page, ask, arrives = true) {
  let asked = null;
  await page.route('**/keys', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (arrives) await route.fetch();
    asked = { path: new URL(route.request().url()).pathname, body: route.request().postData() };
  });
  await ask();
  await until(() => asked);
  await away(page);
  await page.unroute('**/keys');
  return asked;
}
/** A device that was made for the hub on this computer, whose page went away before the key of that hub. */
async function halfMade(arrives = false) {
  w.seed({ linked: false });
  w.devices.length = 0;
  const page = await computer(DESKTOP, { hub: { shockers: [420] }, path: '/#/devices/add/pishock' });
  await loseKey(page, async () => {
    await through(page, 'USB');
    await button(page, 'Añadir').click();
  }, arrives);
  expect([w.devices.length, w.keys.length]).toEqual([1, arrives ? 1 : 0]);
  return { page, half: w.devices[0] };
}
/** What is written down of a set-up that did not end. */
const begun = (page) => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('concurrent-unfinished')));
const begunDevices = async (page) => (await begun(page)).flatMap(([, saved]) => JSON.parse(saved).devices);
const GRANT = lent({ sound: true, maxIntensity: 55, maxDuration: null, games: true });

for (const [what, arrives] of [['before its key was asked for', false], ['with its key, whose answer nobody heard', true]])
  it(`a page that is closed after the device was made, ${what}, leaves a device that the next visit takes away`, async () => {
    const { page } = await halfMade(arrives);
    await page.goto(w.origin + '/');
    await until(() => w.devices.length === 0);
    await page.getByText('¿Qué vas a controlar?').waitFor();
    expect(w.keys).toEqual([]);
    // A key that is not there may still come. An hour later it never will, and nothing is written down for ever.
    await page.clock.install({ time: Date.now() + 3_600_000 });
    await page.reload();
    await until(async () => !(await begun(page)).length);
  });

for (const [how, change] of [
  ['it has another name', (half) => (half.name = 'Pata izquierda')],
  ['it is paused', (half) => (half.paused = true)],
  ['somebody may use it', (half) => w.lend({ id: half.spaceId }, 'vera', { [half.id]: GRANT })],
  ['there is a link to it', (half) => w.invitations.set('AAAA-BBBB-CCCC', { kind: 'guest', name: 'Fiesta', grant: GRANT, devices: [half.id] })],
  ['an integration may use it', (half) => w.integrations.push({ id: 'i1', name: 'Juego', returnsTo: 'game.test', modes: ['vibrate'], userId: 'ada', grants: { [half.id]: GRANT } })],
  ['it has a button', (half) => w.keyOf(half.id, { id: 'phone', name: 'Widget', cable: false, shot: { mode: 'vibrate', intensity: 20, durationMs: 500 } })],
  ['it was used', () => (w.uses = [{ id: 1, at: new Date().toISOString(), who: 'owner', name: null, app: null, mode: 'vibrate', intensity: 20, durationMs: 500 }])],
])
  it(`a device that was left half made stays when ${how} by the next visit`, async () => {
    const { page, half } = await halfMade();
    change(half);
    await page.goto(w.origin + '/');
    await until(async () => !(await begunDevices(page)).length);
    await page.locator('.name').waitFor();
    expect(w.devices.map((d) => d.id)).toEqual([half.id]);
  });

it('a device that was left half made waits for its own account, whoever comes before', async () => {
  const { page, half } = await halfMade();
  // The same browser, with what it has written down, and somebody else signed in.
  const kept = await begun(page);
  expect(JSON.stringify(kept)).not.toContain('ck_');
  const browser = `localStorage.getItem('test-carried') || Object.assign(localStorage, { 'test-carried': '1' }, Object.fromEntries(${JSON.stringify(kept)}))`;
  const vera = await open(DESKTOP, { user: 'vera', init: browser });
  await vera.getByText('¿Qué vas a controlar?').waitFor();
  await vera.waitForTimeout(400);
  expect(await begun(vera)).toEqual(kept);
  expect(w.devices).toEqual([half]);
  const ada = await open(DESKTOP, { init: browser });
  await until(() => w.devices.length === 0);
  await until(async () => !(await begunDevices(ada)).length);
});

it('a device that waits for another try is not taken away by the page of another tab, however long it waits', async () => {
  w.seed({ linked: false });
  w.devices.length = 0;
  const page = await computer(DESKTOP, { hub: { shockers: [420] }, path: '/#/devices/add/pishock' });
  await page.route('**/keys', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, json: { error: 'state_unavailable' } }) : route.fallback()));
  await through(page, 'USB');
  await button(page, 'Añadir').click();
  await page.getByRole('alert').waitFor();
  const [half] = w.devices;
  const other = await page.context().newPage();
  await other.clock.install({ time: Date.now() + 3_600_000 });
  await other.goto(w.origin + '/');
  await other.locator('.name').waitFor();
  await page.waitForTimeout(400);
  expect(w.devices).toEqual([half]);
  await other.close();
  await page.unroute('**/keys');
  await button(page, 'Añadir').click();
  await until(() => w.cables.size === 1);
  expect(w.devices).toEqual([half]);
});

it('a key whose answer was lost with the page is taken back on the next visit, and no other with the same name', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { shockers: [420] }, path: `/#/devices/${device.id}/connection/add` });
  await loseKey(page, () => through(page, 'USB'));
  const [lost] = w.keys;
  // Two computers may have the same name, and one of them is in use.
  const twin = await computer(DESKTOP, { hub: { shockers: [420] }, path: `/#/devices/${device.id}/connection` });
  await through(twin, 'Añadir');
  await state(twin, 'Conectado');
  const [, used] = w.keys;
  w.keyOf(device.id, { id: 'phone' });
  await page.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await until(() => !w.keys.includes(lost));
  await until(async () => !(await begun(page)).length);
  expect(w.keys.map((k) => k.id)).toEqual([used.id, 'phone']);
  await page.getByText('Pixel 9').waitFor();
  await until(async () => (await button(page, /^Quitar USB/).count()) === 2);
  await shot(page, 'pc-two-alike-desktop');
  await state(twin, 'Conectado');
  expect(cables()).toHaveLength(1);
});

it('a key that never got to the server takes nobody else with it', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { shockers: [420] }, path: `/#/devices/${device.id}/connection/add` });
  const asked = await loseKey(page, () => through(page, 'USB'), false);
  const twin = await computer(DESKTOP, { hub: { shockers: [420] }, path: `/#/devices/${device.id}/connection` });
  await through(twin, 'Añadir');
  await state(twin, 'Conectado');
  const [used] = w.keys;
  await page.goto(`${w.origin}/#/devices/${device.id}`);
  await page.getByRole('link', { name: /^Conexión/ }).waitFor();
  await page.waitForTimeout(500);
  expect(w.keys).toEqual([used]);
  // The server was slow, and made it only after that visit looked. The next one finds it.
  await fetch(w.origin + asked.path, { method: 'POST', headers: { authorization: `Bearer ${w.token('ada')}` }, body: asked.body });
  expect(w.keys).toHaveLength(2);
  await page.reload();
  await until(() => w.keys.length === 1);
  expect(w.keys).toEqual([used]);
});

it('adding USB again after a key was lost leaves one, also when the device was half made', async () => {
  const { page, half } = await halfMade(true);
  await page.goto(`${w.origin}/#/devices/${half.id}/connection/add`);
  await through(page, 'USB');
  await heading(page, 'Conexión');
  await state(page, 'Conectado');
  expect(w.keys).toHaveLength(1);
  expect(w.devices).toEqual([half]);
  // It is a device like any other now.
  await page.reload();
  await state(page, 'Conectado');
  expect(w.devices).toEqual([half]);
});

it('a key that is on its way in one tab is not taken back by another one', async () => {
  const { device } = w.seed({ shocker: 420 });
  const page = await computer(DESKTOP, { hub: { shockers: [420] }, path: `/#/devices/${device.id}/connection/add` });
  let let_go;
  const held = new Promise((resolve) => (let_go = resolve));
  await page.route('**/keys', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await through(page, 'USB');
  await until(() => w.keys.length === 1);
  const other = await page.context().newPage();
  await other.goto(`${w.origin}/#/devices/${device.id}/connection`);
  await button(other, /^Quitar USB/).waitFor();
  await other.waitForTimeout(500);
  let_go();
  await state(page, 'Conectado');
  expect(w.hits('DELETE', /./)).toEqual([]);
  await other.reload();
  await state(other, 'En otra pestaña');
  expect(w.keys).toHaveLength(1);
});

it('is not offered without Web Serial, on an Android phone or in the demo, and in our app it says how', async () => {
  w.seed({ linked: false });
  const path = '/#/devices/add';
  const agent = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/160.0.0.0 Mobile Safari/537.36';
  const none = { init: "Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true })" };
  const android = { ...PHONE, userAgent: agent };
  const pages = [await open(DESKTOP, { path, ...none }), await open(android, { path, init: usbHub() }), await open(DESKTOP, { path: '/?demo' + path.slice(1), init: usbHub() })];
  for (const page of pages) {
    // With one way there is nothing to choose.
    await through(page, 'PiShock');
    await heading(page, 'Wi-Fi');
    await page.goBack();
    await through(page, 'OpenShock');
    await link(page, 'OpenShock.app').waitFor();
    expect(await page.getByText(/USB/).count()).toBe(0);
  }
  const app = await open(android, { path: '/?android=0&version=0.2.0&revision=21' + path.slice(1) });
  await through(app, 'PiShock', 'USB');
  await app.getByText('Conecta el hub a este móvil').waitFor();
  await shot(app, 'app-usb-phone');
  await app.getByText('Abre su notificación').waitFor();
  // One that can open its set-up from here.
  const newer = await open(android, { path: '/?android=0&version=0.2.0&revision=30&word=a-word-of-the-app' + path.slice(1) });
  await through(newer, 'PiShock', 'USB');
  expect(await link(newer, 'Conectar').getAttribute('href')).toBe('intent://usb#Intent;scheme=concurrent;package=app.concurrent.android;end');
  await shot(newer, 'app-usb-opens-phone');
  // The ones from before it could have a hub, and then one with OpenShock.
  const middle = await open(android, { path: '/?android=0&version=0.1.0&revision=20' + path.slice(1) });
  await through(middle, 'OpenShock');
  await link(middle, 'OpenShock.app').waitFor();
  expect(await link(middle, 'USB').count()).toBe(0);
  await through(middle, 'Añadir', 'PiShock');
  await link(middle, 'USB').waitFor();
  const old = await open(android, { path: '/?android=0&version=0.1.0&revision=18' + path.slice(1) });
  await through(old, 'PiShock');
  await heading(old, 'Wi-Fi');
});

it('says that a hub has no shockers, and there is a way back', async () => {
  const page = await computer(DESKTOP, { hub: { shockers: [] }, path: '/#/devices/add/pishock' });
  await through(page, 'USB');
  await page.getByText('El hub no tiene shockers').waitFor();
  await through(page, 'PiShock');
  await heading(page, 'PiShock');
});

it('is in English too', async () => {
  const { device } = w.seed({ linked: false });
  const page = await open({ ...DESKTOP, locale: 'en-GB' }, { path: `/#/devices/${device.id}/connection`, init: usbHub() });
  await through(page, 'Add', 'USB');
  await button(page, /^Shocker 420/).waitFor();
  await shot(page, 'pc-en-pishock');
  await button(page, /^Shocker 420/).click();
  await state(page, 'Connected');
  await button(page, /^Remove USB from Chrome on Linux/).waitFor();
  expect(w.keys[0].name).toBe('Chrome on Linux');
  await shot(page, 'pc-en-connected');
});
