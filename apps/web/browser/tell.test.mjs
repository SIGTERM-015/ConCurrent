import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { linked, open, PHONE, shot, until, w, lent, fits } from './harness.mjs';

const VERA = lent({ sound: true, maxIntensity: 55, maxDuration: 5, games: true });
// Headless Chromium has no push service. This stands in for it.
const pushes = (permission) => `(() => {
  if (self !== top) return;
  let now = null;
  const keys = { p256dh: 'B' + 'a'.repeat(86), auth: 'b'.repeat(22) };
  Notification.requestPermission = async () => '${permission}';
  Object.defineProperty(Notification, 'permission', { get: () => '${permission}' });
  const made = () => (now = { endpoint: 'https://fcm.googleapis.com/fcm/send/vera', options: {}, unsubscribe: async () => (now = null), toJSON: () => ({ endpoint: now.endpoint, keys }) });
  if (localStorage.getItem('concurrent-told')?.endsWith('on')) made();
  Object.defineProperty(navigator.serviceWorker, 'ready', { get: async () => ({ pushManager: { getSubscription: async () => now, subscribe: async () => made() } }) });
})();`;
const world = () => {
  const { space, device } = w.seed();
  for (const id of ['vera', 'leo']) w.lend(space, id, { [device.id]: { ...VERA } });
  return device;
};
const vera = (permission = 'granted', options = PHONE) => open(options, { user: 'vera', init: pushes(permission) });
const asked = (page) => page.getByText('Ada quiere avisarte cuando se lo ponga.');

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`lets the owner choose whom to tell, and that person accepts it (${size})`, async () => {
    world();
    const ada = await open(options, { path: '/#/access/person/vera/tell' });
    const guest = await vera('granted', options);
    await linked(guest);
    expect(await asked(guest).count()).toBe(0);
    await ada.getByRole('heading', { name: 'Avisar al ponérmelo', level: 1 }).waitFor();
    const choice = ada.getByRole('switch', { name: 'Avisar a Vera de Collar' });
    expect(await choice.getAttribute('aria-checked')).toBe('false');
    await choice.tap();
    await ada.getByText('Aún no ha respondido').waitFor();
    await ada.waitForTimeout(200);
    await shot(ada, `tell-${size}`);
    // At once, without opening it again.
    await asked(guest).waitFor();
    for (const page of [ada, guest]) await fits(page);
    await shot(guest, `tell-guest-${size}`);
    await guest.getByRole('button', { name: 'Activar' }).tap();
    await asked(guest).waitFor({ state: 'detached' });
    expect(w.pushes).toMatchObject([{ userId: 'vera', language: 'es' }]);
    await ada.getByText('Aún no ha respondido').waitFor({ state: 'detached' });
    expect(await choice.getAttribute('aria-checked')).toBe('true');
    // It is for her alone.
    await ada.getByRole('link', { name: 'Vera' }).tap();
    await ada.getByRole('link', { name: 'Avisar al ponérmelo Collar' }).waitFor();
    await ada.goto(`${w.origin}/#/access/person/leo/tell`);
    expect(await ada.getByRole('switch', { name: 'Avisar a Leo de Collar' }).getAttribute('aria-checked')).toBe('false');
    await shot(ada, `tell-list-${size}`);
  });

const access = (page) => page.getByRole('button', { name: 'Acceso' }).tap();
const mine = (page) => page.getByRole('switch', { name: 'Avisos de Ada' });
const wants = (device, takes) => Object.assign(w.members.find((m) => m.userId === 'vera'), { told: { [device.id]: true }, takes: takes === undefined ? {} : { [device.id]: takes } });

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`shows who shared with you, and turns their notifications on and off there (${size})`, async () => {
    const device = world();
    const page = await vera('granted', options);
    await linked(page);
    await access(page);
    await page.locator('.row', { hasText: 'Ada' }).getByText('Collar', { exact: true }).waitFor();
    expect(await mine(page).count()).toBe(0);
    wants(device);
    await page.reload();
    await mine(page).tap();
    await until(() => w.pushes.length === 1);
    await page.getByText('Collar · Avisos', { exact: true }).waitFor();
    expect(w.members.find((m) => m.userId === 'vera').takes).toEqual({ [device.id]: true });
    await fits(page);
    await shot(page, `shared-${size}`);
    await mine(page).tap();
    await page.getByText('Collar · Avisos apagados').waitFor();
    expect(w.members.find((m) => m.userId === 'vera').takes).toEqual({ [device.id]: false });
    expect(await asked(page).count()).toBe(0);
  });

it('gives this browser again on every visit, and signing out takes it away', async () => {
  const device = world();
  wants(device);
  const page = await vera();
  await page.getByRole('button', { name: 'Activar' }).tap();
  await until(() => w.pushes.length === 1);
  // The server forgot it. The next visit gives it again.
  w.pushes = [];
  await page.reload();
  await until(() => w.pushes.length === 1);
  await page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
  await until(() => w.pushes.length === 0);
});

for (const [how, permission, button] of [['No', 'granted', 'No'], ['the browser says no', 'denied', 'Activar']])
  it(`turns the switch of the owner off when they refuse, and asks again when it is turned on (${how})`, async () => {
    const device = world();
    wants(device);
    const ada = await open(PHONE, { path: '/#/access/person/vera/tell' });
    const guest = await vera(permission);
    const choice = ada.getByRole('switch', { name: 'Avisar a Vera de Collar' });
    expect(await choice.getAttribute('aria-checked')).toBe('true');
    await guest.getByRole('button', { name: button, exact: true }).tap();
    await asked(guest).waitFor({ state: 'detached' });
    if (permission === 'denied') {
      await guest.getByRole('dialog', { name: 'Notificaciones bloqueadas' }).getByText(/^En los ajustes del navegador/).waitFor();
      await guest.getByRole('button', { name: 'Cerrar' }).tap();
    }
    await ada.getByText('Lo ha rechazado').waitFor();
    expect(await choice.getAttribute('aria-checked')).toBe('false');
    await shot(ada, `refused-${permission}`);
    await guest.reload();
    await linked(guest);
    expect(await asked(guest).count()).toBe(0);
    await choice.tap();
    await asked(guest).waitFor();
    await ada.getByText('Aún no ha respondido').waitFor();
    expect(w.pushes).toEqual([]);
  });

it('asks again who had said yes when the permission is gone', async () => {
  const device = world();
  wants(device, true);
  const page = await vera('default');
  await page.evaluate(() => localStorage.setItem('concurrent-told', 'vera on'));
  await page.reload();
  await asked(page).waitFor();
  const blocked = await vera('denied');
  await blocked.evaluate(() => localStorage.setItem('concurrent-told', 'vera on'));
  await blocked.reload();
  await linked(blocked);
  expect(await asked(blocked).count()).toBe(0);
  await access(blocked);
  expect(await mine(blocked).getAttribute('aria-checked')).toBe('false');
});

it('shows the message with the icons of the app', async () => {
  // The headless shell of the other tests never allows notifications.
  const chrome = await chromium.launch({ channel: 'chromium' });
  try {
    const context = await chrome.newContext();
    await context.grantPermissions(['notifications'], { origin: w.origin });
    const page = await context.newPage();
    await page.goto(`${w.origin}/?demo`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await context.newCDPSession(page);
    const registration = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && resolve(e.registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    const message = { origin: w.origin, registrationId: await registration, data: JSON.stringify({ title: 'Ada se lo ha puesto', body: 'Collar', tag: 'told' }) };
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, new URL(n.icon).pathname, new URL(n.badge).pathname]));
    // A Chromium that has just started now and then loses a notification that the worker did show. With its tag, sending the
    // message again never makes two.
    await until(async () => {
      await cdp.send('ServiceWorker.deliverPushMessage', message);
      await page.waitForTimeout(300);
      return (await shown()).length === 1;
    });
    expect(await shown()).toEqual([['Ada se lo ha puesto', 'Collar', '/icon-192.png', '/badge-96.png']]);
    expect((await context.request.get(`${w.origin}/badge-96.png`)).headers()['content-type']).toBe('image/png');
  } finally {
    await chrome.close();
  }
});
