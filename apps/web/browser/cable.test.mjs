import { OWNER_GRANT } from '@concurrent/core';
import { describe, expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, centre, holding, sending, stamp, choose, optionsOf, fits, twice } from './harness.mjs';

const path = '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel%209';
const on = (page) => page.getByRole('button', { name: /^(Activar USB|Añadir)$/ });
/** What needs no answer. */
const certain = (page, shocker) => page.locator('.formrow', { hasText: `Shocker ${shocker}` }).locator('b').innerText();
const back = (page) => page.getByRole('link', { name: 'Volver a la app' });
const choice = (page, shocker) => page.getByLabel(`Shocker ${shocker}`);
const chosen = (page, shocker) => choice(page, shocker).innerText();
/** The owner has two devices, and the hub has the shocker of the first. */
function seed() {
  const { space, device } = w.seed({ shocker: 420 });
  const other = { ...device, id: 'cuff', name: 'Banda', shocker: 999 };
  w.devices.push(other);
  return { space, device, other };
}
/** The keys on board of the way back into the app. */
const handed = async (page) => {
  const href = await back(page).getAttribute('href');
  return { href, keys: JSON.parse(decodeURIComponent(/;S\.keys=([^;]+);/.exec(href)[1])) };
};

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['dark', { ...PHONE, colorScheme: 'dark' }]])
  it(`pairs each shocker of the hub with a device, and hands the keys to the app (${size})`, async () => {
    const { device, other } = seed();
    const page = await open(options, { path });
    expect(await certain(page, 420)).toBe('Collar');
    // Nobody knows the number of this one, so it is a question, and nothing is chosen for them.
    expect(await chosen(page, 421)).toBe('Elige');
    await choose(choice(page, 421), 'Banda');
    await fits(page);
    await shot(page, `cable-${size}`);
    await on(page).click();
    const { href, keys } = await handed(page);
    await shot(page, `cable-ready-${size}`);
    expect(keys).toEqual([
      { device: device.id, shocker: 420, key: expect.stringMatching(/^ck_[\w-]{43}$/) },
      { device: other.id, shocker: 421, key: expect.stringMatching(/^ck_[\w-]{43}$/) },
    ]);
    expect(href.replace(/S\.keys=[^;]+;/, '')).toBe(
      `intent://cable#Intent;scheme=concurrent;package=app.concurrent.android;S.state=nonce-of-the-cable;S.server=${encodeURIComponent(w.origin)};S.language=es;S.theme=auto;S.vision=normal;end`,
    );
    expect(w.hits('POST', /\/keys$/).map(({ body: { id: _, ...asked } }) => asked)).toEqual([{ name: 'Pixel 9', cable: { shocker: 420 } }, { name: 'Pixel 9', cable: { shocker: 421 } }]);
  });

it('two quick taps make one device and one key for each shocker', async () => {
  const page = await open(PHONE, { path });
  await twice(on(page));
  const { keys } = await handed(page);
  expect(keys.map(({ shocker }) => shocker)).toEqual([420, 421]);
  expect([w.devices.length, w.hits('POST', /\/keys$/).length]).toEqual([2, 2]);
});

it('gives each device to one shocker only, and leaves out the ones without any', async () => {
  const { device } = seed();
  // Two that nobody knows the number of.
  w.connections[0].deviceIds = [];
  const page = await open(PHONE, { path: path + '&app=nightly' });
  await choose(choice(page, 420), 'Collar');
  await choose(choice(page, 421), 'Collar');
  expect(await chosen(page, 420)).toBe('Elige');
  await choose(choice(page, 420), 'Ninguno');
  await choose(choice(page, 421), 'Ninguno');
  expect(await on(page).isDisabled()).toBe(true);
  await choose(choice(page, 421), 'Collar');
  await on(page).click();
  const { href, keys } = await handed(page);
  expect(href).toContain(';package=app.concurrent.android.nightly;');
  expect(keys.map((k) => [k.device, k.shocker])).toEqual([[device.id, 421]]);
});

it('makes the devices of a hub when there is none, and none when its key cannot be made', async () => {
  const page = await open(PHONE, { user: 'leo', path });
  const names = page.getByLabel('Nombre');
  await names.first().waitFor();
  expect(await names.evaluateAll((all) => all.map((one) => one.value))).toEqual(['Collar', 'Collar 2']);
  await page.getByRole('checkbox', { name: 'Shocker 421' }).uncheck();
  await names.fill('Pata');
  await shot(page, 'cable-new-phone');
  let broken = true;
  await page.route('**/keys', (route) => (broken && route.request().method() === 'POST' ? route.fulfill({ status: 503, json: { error: 'state_unavailable' } }) : route.fallback()));
  await on(page).click();
  await page.getByRole('alert').getByText(/^Pata: El servidor no ha podido/).waitFor();
  broken = false;
  await on(page).click();
  const { keys } = await handed(page);
  expect(w.devices).toMatchObject([{ name: 'Pata', kind: 'pishock' }]);
  expect(keys).toMatchObject([{ device: w.devices[0].id, shocker: 420 }]);
});

it('leaves nothing half done when a key cannot be made, and does it all on the next try', async () => {
  const { other } = seed();
  const page = await open(PHONE, { path });
  let broken = true;
  await page.route(`**/devices/${other.id}/keys`, (route) => (broken ? route.fulfill({ status: 503, json: { error: 'state_unavailable' } }) : route.fallback()));
  await choose(choice(page, 421), 'Banda');
  await on(page).click();
  await page.getByRole('alert').getByText(/^Banda: El servidor no ha podido/).waitFor();
  await until(() => w.keys.length === 0);
  await shot(page, 'cable-error-phone');
  // Also the one that failed, which may be there all the same.
  expect(w.hits('DELETE', /\/keys\//)).toHaveLength(2);
  expect(await chosen(page, 421)).toBe('Banda');
  broken = false;
  await on(page).click();
  expect((await handed(page)).keys).toHaveLength(2);
  expect(w.keys.map((k) => k.name)).toEqual(['Pixel 9', 'Pixel 9']);
});

it('takes back a key that the server made but whose answer was lost, and keeps the one from before', async () => {
  const { device, other } = seed();
  w.keyOf(other.id, { id: 'before', name: 'Pixel 6' });
  const page = await open(PHONE, { path });
  await page.route(`**/devices/${device.id}/keys`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await choose(choice(page, 421), 'Ninguno');
  await on(page).click();
  await page.getByRole('alert').getByText(/^Collar: No hay conexión/).waitFor();
  await until(() => w.hits('DELETE', /\/keys\//).length === 1 && w.keys.length === 1);
  expect(w.keys[0].id).toBe('before');
});

it('the keys that the app got stay, whatever else is opened in that browser', async () => {
  const { device } = seed();
  const page = await open(PHONE, { path });
  await choose(choice(page, 421), 'Banda');
  await on(page).click();
  await handed(page);
  const first = w.keys.map((k) => k.id);
  await page.goto(w.origin + '/');
  await page.locator('.name').waitFor();
  await page.waitForTimeout(400);
  expect(w.keys.map((k) => k.id)).toEqual(first);
  // And another set-up, whose answer is lost with the page. Only that key goes.
  await page.goto(w.origin + path);
  await page.route(`**/devices/${device.id}/keys`, async (route) => (route.request().method() === 'POST' ? void (await route.fetch()) : route.fallback()));
  await on(page).click();
  await until(() => w.keys.length === 3);
  await page.goto(w.origin + '/icon-192.png');
  await page.unroute(`**/devices/${device.id}/keys`);
  await page.goto(w.origin + '/');
  await until(() => w.keys.length === 2);
  expect(w.keys.map((k) => k.id)).toEqual(first);
});

it('offers only the PiShocks of this person, and none with another number', async () => {
  const { device } = seed();
  const theirs = { id: 'home-ines', name: 'De Inés', ownerId: 'ines' };
  w.spaces.push(theirs);
  w.devices.push({ ...device, id: 'open', name: 'OpenShock', kind: 'openshock', shocker: 421 }, { ...device, id: 'hers', name: 'Pulsera', spaceId: theirs.id }, { ...device, id: 'other', name: 'Otro', shocker: 555 });
  w.connections[0].deviceIds.push('other');
  w.lend(theirs, 'ines', {}, { name: 'Inés' });
  w.lend(theirs, 'ada', { hers: OWNER_GRANT });
  const page = await open(PHONE, { path });
  await choice(page, 421).waitFor();
  const { devices } = await page.evaluate(async () => ({ devices: await (await fetch('/api/v1/devices', { headers: { Authorization: 'Bearer ' + (await window.__token()) } })).json() }));
  expect(devices.map((d) => d.id)).toContain('hers');
  expect(await optionsOf(choice(page, 421))).toEqual(['Banda', 'Nuevo', 'Ninguno']);
  expect(await certain(page, 420)).toBe('Collar');
});

it('asks to sign in first', async () => {
  seed();
  const out = await open(PHONE, { user: null, path });
  await out.getByRole('heading', { name: 'Entra' }).waitFor();
});

it('is in English too', async () => {
  seed();
  const page = await open({ ...DESKTOP, colorScheme: 'dark', locale: 'en-GB' }, { path });
  await choose(page.getByLabel('Shocker 421'), 'Banda');
  await shot(page, 'cable-en-dark');
  await page.getByRole('button', { name: 'Turn USB on' }).click();
  await page.getByRole('link', { name: 'Back to the app' }).waitFor();
});

for (const [size, options] of [['phone', PHONE], ['desktop', { ...DESKTOP, colorScheme: 'dark' }]])
  it(`Connection says what has the USB, and takes each away (${size})`, async () => {
    const { device } = w.seed({ linked: false, usb: true });
    w.keyOf(device.id);
    w.keyOf(device.id, { id: 'k3', name: 'Chrome en Windows' });
    w.keyOf(device.id, { id: 'k2', name: 'Widget · hasta 40 %', cable: false });
    const page = await open(options, { path: '/#/devices' });
    await page.getByRole('link', { name: 'Collar USB', exact: true }).click();
    await page.getByRole('link', { name: 'Conexión USB', exact: true }).click();
    const rows = page.locator('.row', { hasText: 'USB' }).locator('small');
    await until(async () => (await rows.count()) === 2);
    expect(await rows.allInnerTexts()).toEqual(['Pixel 9', 'Chrome en Windows']);
    await shot(page, `usb-device-${size}`);
    expect(await page.getByRole('button', { name: 'Quitar Wi-Fi' }).count()).toBe(0);
    await page.getByRole('link', { name: 'Añadir' }).waitFor();
    await page.getByRole('button', { name: 'Quitar USB de Pixel 9' }).click();
    await page.getByText('Hecho').first().waitFor();
    await until(async () => (await rows.allInnerTexts()).join() === 'Chrome en Windows');
    expect(w.keys.map((k) => k.id)).toEqual(['k3', 'k2']);
    await page.getByRole('button', { name: 'Quitar USB de Chrome en Windows' }).click();
    await page.getByText('Simulador', { exact: true }).waitFor();
  });

it('does not list the key of a cable with the buttons', async () => {
  const { device } = w.seed({ online: true });
  w.keyOf(device.id);
  w.keyOf(device.id, { id: 'k2', name: 'Widget · hasta 40 %', cable: false });
  const page = await open(PHONE, { path: '/#/access/integrations' });
  await page.getByText('Widget · hasta 40 %').waitFor();
  expect(await page.getByText('Pixel 9').count()).toBe(0);
});

it('Control says that USB is not connected, until it is', async () => {
  const { device } = w.seed({ linked: false, usb: false });
  w.keyOf(device.id);
  const page = await open();
  await stamp(page, 'Sin USB');
  expect(await page.getByText(/apagado|tiene red|móvil/).count()).toBe(0);
  await shot(page, 'usb-offline-phone');
  await page.getByRole('button', { name: 'Aparatos' }).click();
  await page.getByRole('link', { name: 'Collar USB sin conexión' }).waitFor();
  await page.getByRole('button', { name: 'Control' }).click();
  w.devices[0].usb = true;
  w.push({ type: 'access' });
  await linked(page);
});

it('says it once when USB is lost under the finger, and nothing of it once it is back', async () => {
  const { device } = w.seed({ linked: false, usb: true });
  w.keyOf(device.id);
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  // As the server does it: the heartbeats are refused before the reason comes.
  w.push({ type: 'error', error: 'release_required' });
  await page.waitForTimeout(400);
  w.push({ type: 'error', error: 'send_failed', detail: 'The cable phone is not connected' });
  w.devices[0].usb = false;
  w.push({ type: 'access' });
  await stamp(page, 'Sin USB');
  expect(await page.locator('main').getByText(/USB/).count()).toBe(1);
  await touch.up(1);
  await shot(page, 'usb-lost-phone');
  w.devices[0].usb = true;
  w.push({ type: 'access' });
  await linked(page);
  await until(async () => (await page.locator('main').getByText(/USB/).count()) === 0);
  await page.waitForTimeout(300);
  expect(await page.locator('.line p').innerText()).toBe('');
});

for (const [what, before, after] of [['on', false, true], ['off', true, false]])
  it(`says that the connection changed when USB goes ${what} under the finger`, async () => {
    const { device } = w.seed({ online: true, usb: true });
    const phone = w.keyOf(device.id);
    w.keys = before ? [phone] : [];
    const page = await open();
    await linked(page);
    const { touch } = await holding(page);
    w.push({ type: 'error', error: 'cancelled' });
    w.keys = after ? [phone] : [];
    const reads = w.hits('GET', /\/devices$/).length;
    w.push({ type: 'access' });
    await until(() => w.hits('GET', /\/devices$/).length > reads);
    await touch.up(1);
    await page.waitForTimeout(200);
    await page.getByRole('alert').getByText('La conexión del aparato ha cambiado. Toca otra vez.').waitFor();
    await shot(page, `cable-changes-${what}-phone`);
    await touch.down(1, await centre(page.locator('.touch')));
    await sending(page);
    await touch.up(1);
  });

it('says why a stop did not arrive when USB is not there', async () => {
  const { device } = w.seed({ linked: false, usb: true });
  w.keyOf(device.id);
  const page = await open();
  await linked(page);
  w.stopRefused = 'The cable phone is not connected';
  w.push({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: true, busy: false, warning: false, way: null });
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('.stop-failed').getByText('El USB no está conectado.').waitFor();
});

describe('a phone whose hub has OpenShock', () => {
  const openshock = '/?cable=nonce-of-the-cable&hub=Next&firmware=openshock&phone=Pixel%209';
  const add = (device, change) => w.devices.push({ ...device, shocker: null, radio: null, ...change });

  for (const [size, options] of [['phone', PHONE], ['dark', { ...PHONE, colorScheme: 'dark' }], ['desktop', DESKTOP], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
    it(`asks only which devices, and pairs those that nobody knows when the app comes back (${size})`, async () => {
      const { device } = w.seed({ kind: 'openshock', radio: { shocker: 12345, model: 'caixianlin' } });
      add(device, { id: 'cuff', name: 'Banda' });
      add(device, { id: 'pi', name: 'De PiShock', kind: 'pishock' });
      const page = await open(options, { path: openshock });
      await page.getByRole('heading', { name: 'OpenShock Next' }).waitFor();
      await page.getByRole('checkbox').first().waitFor();
      // The two OpenShocks and a new one. The PiShock has no number, so nothing says that its hub changed.
      expect(await page.getByRole('checkbox').count()).toBe(3);
      expect(await page.locator('main').innerText()).not.toMatch(/\d/);
      expect(await page.getByRole('checkbox', { name: /Collar/ }).isChecked()).toBe(false);
      await page.getByRole('checkbox', { name: /Collar/ }).check();
      await page.getByRole('checkbox', { name: /Banda/ }).check();
      await fits(page);
      await shot(page, `openshock-${size}`);
      await on(page).click();
      const { keys } = await handed(page);
      expect(keys).toEqual([
        { device: device.id, shocker: 12345, model: 'caixianlin', key: expect.stringMatching(/^ck_/) },
        { device: 'cuff', shocker: expect.any(Number), model: 'caixianlin', key: expect.stringMatching(/^ck_/) },
      ]);
      expect(keys[1].shocker).toBeGreaterThan(0);
      expect(keys[1].shocker).not.toBe(12345);
      expect(w.hits('POST', /\/keys$/).map((r) => r.body.cable)).toEqual(keys.map(({ shocker, model }) => ({ shocker, model })));
      // The app has them, and opens the page as always.
      await page.goto(w.origin + '/');
      await page.getByRole('heading', { name: 'Emparejar Banda', level: 1 }).waitFor();
      expect(page.url()).toContain('#/devices/cuff/connection/pair');
      await shot(page, `openshock-pair-${size}`);
    });

  it('makes the first devices of a person with their names alone, each with a number of its own', async () => {
    const page = await open(PHONE, { user: 'leo', path: openshock });
    await page.getByLabel('Nombre').fill('Pata');
    await shot(page, 'openshock-new-phone');
    await on(page).click();
    const { keys } = await handed(page);
    expect(w.devices).toMatchObject([{ name: 'Pata', kind: 'openshock' }]);
    expect(keys).toEqual([{ device: w.devices[0].id, shocker: expect.any(Number), model: 'caixianlin', key: expect.stringMatching(/^ck_/) }]);
  });

  it('gives the only OpenShock there is its USB with one tap, and nothing to type', async () => {
    const { device } = w.seed({ kind: 'openshock', radio: { shocker: 12345, model: 'd80' } });
    const page = await open(PHONE, { path: openshock });
    await on(page).click();
    expect((await handed(page)).keys).toMatchObject([{ device: device.id, shocker: 12345, model: 'd80' }]);
  });

  it('a PiShock whose hub has OpenShock now is still the same device, with a tap on it', async () => {
    const { device } = w.seed({ shocker: 420 });
    const page = await open(PHONE, { path: openshock });
    await page.getByRole('button', { name: /^Collar/ }).click();
    expect((await handed(page)).keys).toMatchObject([{ device: device.id, shocker: 420, model: 'caixianlin' }]);
    expect(w.devices).toMatchObject([{ id: device.id, kind: 'openshock' }]);
  });
});
