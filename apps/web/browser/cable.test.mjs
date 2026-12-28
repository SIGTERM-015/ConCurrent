import { expect, it } from 'vitest';
import { DESKTOP, PHONE, w, open, shot, linked, until, centre, holding } from './harness.mjs';

const path = '/?cable=nonce-of-the-cable&hub=Next&shockers=420,421&phone=Pixel%209';
const on = (page) => page.getByRole('button', { name: 'Activar el modo cable' });
const back = (page) => page.getByRole('link', { name: 'Volver a la app' });
const choice = (page, shocker) => page.getByLabel(`Shocker ${shocker}`);
const chosen = (page, shocker) => choice(page, shocker).locator('option:checked').innerText();
const key = (deviceId, change) => ({ id: 'k1', deviceId, userId: 'ada', name: 'Pixel 9', shot: null, notice: false, cable: true, createdAt: '2026-01-01T00:00:00.000Z', ...change });
/** The owner has two devices, and the hub has the shocker of the first. */
function seed() {
  const { space, device } = w.seed({ shocker: 420 });
  const other = { ...device, id: 'banda', name: 'Banda', shocker: 999 };
  w.devices.push(other);
  return { space, device, other };
}
/** The keys on board of the way back into the app. */
const handed = async (page) => {
  const href = await back(page).getAttribute('href');
  return { href, keys: JSON.parse(decodeURIComponent(/;S\.keys=([^;]+);/.exec(href)[1])) };
};

for (const [size, options] of [['phone', PHONE], ['desktop', DESKTOP], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }], ['oscuro', { ...PHONE, colorScheme: 'dark' }]])
  it(`pairs each shocker of the hub with a device, and hands the keys to the app (${size})`, async () => {
    const { device, other } = seed();
    const page = await open(options, { path });
    expect(await chosen(page, 420)).toBe('Collar');
    expect(await chosen(page, 421)).toBe('Ninguno');
    await choice(page, 421).selectOption('Banda');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, `cable-${size}`);
    await on(page).click();
    const { href, keys } = await handed(page);
    await shot(page, `cable-listo-${size}`);
    expect(keys).toEqual([
      { device: device.id, shocker: 420, key: expect.stringMatching(/^ck_[\w-]{43}$/) },
      { device: other.id, shocker: 421, key: expect.stringMatching(/^ck_[\w-]{43}$/) },
    ]);
    expect(href.replace(/S\.keys=[^;]+;/, '')).toBe(
      `intent://cable#Intent;scheme=concurrent;package=app.concurrent.android;S.state=nonce-of-the-cable;S.server=${encodeURIComponent(w.origin)};S.language=es;S.theme=auto;end`,
    );
    expect(w.hits('POST', /\/keys$/).map((r) => r.body)).toEqual([{ name: 'Pixel 9', cable: { shocker: 420 } }, { name: 'Pixel 9', cable: { shocker: 421 } }]);
  });

it('gives each device to one shocker only, and leaves out the ones without any', async () => {
  const { device } = seed();
  const page = await open(PHONE, { path: path + '&app=nightly' });
  await choice(page, 421).selectOption('Collar');
  expect(await chosen(page, 420)).toBe('Ninguno');
  await choice(page, 421).selectOption('Ninguno');
  expect(await on(page).isDisabled()).toBe(true);
  await choice(page, 421).selectOption('Collar');
  await on(page).click();
  const { href, keys } = await handed(page);
  expect(href).toContain(';package=app.concurrent.android.nightly;');
  expect(keys.map((k) => [k.device, k.shocker])).toEqual([[device.id, 421]]);
});

it('leaves nothing half done when a key cannot be made, and does it all on the next try', async () => {
  const { other } = seed();
  const page = await open(PHONE, { path });
  let broken = true;
  await page.route(`**/devices/${other.id}/keys`, (route) => (broken ? route.fulfill({ status: 503, json: { error: 'state_unavailable' } }) : route.fallback()));
  await choice(page, 421).selectOption('Banda');
  await on(page).click();
  await page.getByRole('alert').getByText(/^Banda: El servidor no ha podido/).waitFor();
  await until(() => w.keys.length === 0);
  await shot(page, 'cable-error-phone');
  expect(w.hits('DELETE', /\/keys\//)).toHaveLength(1);
  expect(await chosen(page, 421)).toBe('Banda');
  broken = false;
  await on(page).click();
  expect((await handed(page)).keys).toHaveLength(2);
  expect(w.keys.map((k) => k.name)).toEqual(['Pixel 9', 'Pixel 9']);
});

it('takes back a key that the server made but whose answer was lost, and keeps the one from before', async () => {
  const { device, other } = seed();
  w.keys.push(key(other.id, { id: 'before', name: 'Pixel 6' }));
  const page = await open(PHONE, { path });
  await page.route(`**/devices/${device.id}/keys`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await on(page).click();
  await page.getByRole('alert').getByText(/^Collar: No hay conexión/).waitFor();
  await until(() => w.hits('DELETE', /\/keys\//).length === 1 && w.keys.length === 1);
  expect(w.keys[0].id).toBe('before');
});

it('offers only the PiShocks of this person', async () => {
  const { device } = seed();
  const theirs = { id: 'casa-ines', name: 'De Inés', ownerId: 'ines' };
  w.spaces.push(theirs);
  w.devices.push({ ...device, id: 'open', name: 'OpenShock', kind: 'openshock', shocker: 421 }, { ...device, id: 'hers', name: 'Pulsera', spaceId: theirs.id });
  const grant = { view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: true };
  w.members.push({ spaceId: theirs.id, userId: 'ines', name: 'Inés', grants: {} });
  w.members.find((m) => m.userId === 'ada').grants.hers = grant;
  const page = await open(PHONE, { path });
  await choice(page, 421).waitFor();
  expect(await choice(page, 421).locator('option').allInnerTexts()).toEqual(['Ninguno', 'Collar', 'Banda']);
  expect(await chosen(page, 421)).toBe('Ninguno');
});

it('is only for who has a PiShock of their own, and asks to sign in first', async () => {
  seed();
  const nobody = await open(PHONE, { user: 'leo', path });
  await nobody.getByRole('heading', { name: 'No tienes ningún PiShock' }).waitFor();
  await shot(nobody, 'cable-sin-aparatos-phone');
  expect(await nobody.getByRole('link', { name: 'Ir a ConCurrent' }).getAttribute('href')).toBe('/');
  const out = await open(PHONE, { user: null, path });
  await out.getByRole('heading', { name: 'Entra' }).waitFor();
});

it('is in English too', async () => {
  seed();
  const page = await open({ ...DESKTOP, colorScheme: 'dark', locale: 'en-GB' }, { path });
  await page.getByLabel('Shocker 421').selectOption('Banda');
  await shot(page, 'cable-en-dark');
  await page.getByRole('button', { name: 'Turn cable mode on' }).click();
  await page.getByRole('link', { name: 'Back to the app' }).waitFor();
});

for (const [size, options] of [['phone', PHONE], ['desktop', { ...DESKTOP, colorScheme: 'dark' }]])
  it(`Aparatos says which phone has the cable, and turns it off (${size})`, async () => {
    const { device } = w.seed({ online: true, shocker: 420 });
    w.keys.push(key(device.id), key(device.id, { id: 'k2', name: 'Widget · hasta 40 %', cable: false }));
    const page = await open(options, { path: '/#/aparatos' });
    await page.getByText('Cable · Pixel 9', { exact: true }).waitFor();
    await page.locator('.side .row', { hasText: 'Collar' }).first().click();
    await page.waitForTimeout(150);
    await shot(page, `cable-aparato-${size}`);
    expect(await page.getByRole('button', { name: /^(Desconectar|Cambiar de aparato)/ }).count()).toBe(0);
    await page.getByRole('button', { name: 'Desactivar el modo cable' }).click();
    await page.getByText('Hecho').first().waitFor();
    await page.getByRole('button', { name: 'Collar Casa' }).waitFor();
    expect(w.keys.map((k) => k.id)).toEqual(['k2']);
  });

it('does not list the key of a cable with the buttons', async () => {
  const { device } = w.seed({ online: true });
  w.keys.push(key(device.id), key(device.id, { id: 'k2', name: 'Widget · hasta 40 %', cable: false }));
  const page = await open(PHONE, { path: '/#/acceso' });
  await page.getByText('Avanzado').click();
  await page.getByText('Widget · hasta 40 %').waitFor();
  expect(await page.getByText('Pixel 9').count()).toBe(0);
});

it('Control says that the phone of the cable is not connected, until it is', async () => {
  const { device } = w.seed({ online: false });
  w.keys.push(key(device.id));
  const page = await open();
  await page.getByText('El móvil del cable no está conectado').waitFor();
  await page.locator('.link', { hasText: 'Móvil sin conexión' }).waitFor();
  expect(await page.getByText(/apagado|tiene red/).count()).toBe(0);
  await shot(page, 'cable-sin-movil-phone');
  await page.getByRole('button', { name: 'Aparatos' }).click();
  await page.getByText('Cable · Pixel 9 · Móvil sin conexión').waitFor();
  await page.getByRole('button', { name: 'Control' }).click();
  w.devices[0].online = true;
  w.push({ type: 'access' });
  await linked(page);
});

it('says it once when the phone is lost under the finger, and nothing of it once the phone is back', async () => {
  const { device } = w.seed({ online: true });
  w.keys.push(key(device.id));
  const page = await open();
  await linked(page);
  const { touch } = await holding(page);
  // As the server does it: the heartbeats are refused before the reason comes.
  w.push({ type: 'error', error: 'release_required' });
  await page.waitForTimeout(400);
  w.push({ type: 'error', error: 'send_failed', detail: 'The cable phone is not connected' });
  w.devices[0].online = false;
  w.push({ type: 'access' });
  await page.locator('.link', { hasText: 'Móvil sin conexión' }).waitFor();
  expect(await page.getByText(/móvil del cable/).allInnerTexts()).toEqual(['El móvil del cable no está conectado']);
  await touch.up(1);
  await shot(page, 'cable-perdido-phone');
  w.devices[0].online = true;
  w.push({ type: 'access' });
  await linked(page);
  await page.getByText('Mantén pulsado y desliza').waitFor();
  expect(await page.getByText(/móvil del cable/).count()).toBe(0);
});

for (const [what, before, after] of [['on', false, true], ['off', true, false]])
  it(`says that the connection changed when cable mode goes ${what} under the finger`, async () => {
    const { device } = w.seed({ online: true });
    const phone = key(device.id);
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
    await shot(page, `cable-cambia-${what}-phone`);
    await touch.down(1, await centre(page.locator('.touch')));
    await page.locator('.read-state', { hasText: 'Enviando' }).waitFor();
    await touch.up(1);
  });

it('says why a stop did not arrive when the phone is not there', async () => {
  const { device } = w.seed({ online: true });
  w.keys.push(key(device.id));
  const page = await open();
  await linked(page);
  w.stopRefused = 'The cable phone is not connected';
  w.push({ type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: true, busy: false, warning: false });
  await page.getByRole('button', { name: 'Parar otra vez' }).tap();
  await page.locator('.stop-failed').getByText('El móvil del cable no está conectado.').waitFor();
});
