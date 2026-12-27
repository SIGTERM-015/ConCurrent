import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { linked, open, PHONE, shot, until, w } from './harness.mjs';

const VERA = { view: true, vibrate: true, sound: true, shock: false, maxIntensity: 55, maxDuration: 5, cooldown: 0, games: true, webhooks: false };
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
  for (const [userId, name] of [['vera', 'Vera'], ['leo', 'Leo']]) w.members.push({ spaceId: space.id, userId, name, grants: { [device.id]: { ...VERA } } });
  return device;
};
const vera = (permission = 'granted', options = PHONE) => open(options, { user: 'vera', init: pushes(permission) });
const asked = (page) => page.getByText('Ada quiere avisarte cuando se lo ponga.');

for (const [size, options] of [['phone', PHONE], ['320', { ...PHONE, viewport: { width: 320, height: 568 } }]])
  it(`lets the owner choose whom to tell, and that person accepts it (${size})`, async () => {
    world();
    const ada = await open(options, { path: '/#/acceso' });
    const guest = await vera('granted', options);
    await linked(guest);
    expect(await asked(guest).count()).toBe(0);
    await ada.getByRole('button', { name: /^Avisar cuando me lo pongo A nadie/ }).tap();
    await ada.getByRole('switch', { name: 'Avisar a Vera' }).tap();
    await ada.getByText('Aún no ha respondido.').waitFor();
    await ada.waitForTimeout(200);
    await shot(ada, `avisar-${size}`);
    // At once, without opening it again.
    await asked(guest).waitFor();
    for (const page of [ada, guest]) expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(guest, `avisar-invitada-${size}`);
    await guest.getByRole('button', { name: 'Activar' }).tap();
    await asked(guest).waitFor({ state: 'detached' });
    expect(w.pushes).toMatchObject([{ userId: 'vera', language: 'es' }]);
    await ada.getByRole('button', { name: 'Cerrar' }).tap();
    await ada.getByRole('button', { name: /^Avisar cuando me lo pongo A Vera/ }).waitFor();
    await shot(ada, `avisar-lista-${size}`);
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
    await page.getByText('Collar · No te avisa cuando se lo pone').waitFor();
    expect(await mine(page).count()).toBe(0);
    wants(device);
    await page.reload();
    await mine(page).tap();
    await until(() => w.pushes.length === 1);
    await page.getByText('Collar · Te avisa cuando se lo pone').waitFor();
    expect(w.members.find((m) => m.userId === 'vera').takes).toEqual({ [device.id]: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, `compartido-${size}`);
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
    const ada = await open(PHONE, { path: '/#/acceso' });
    const guest = await vera(permission);
    await ada.getByRole('button', { name: /^Avisar cuando me lo pongo A Vera/ }).tap();
    const choice = ada.getByRole('switch', { name: 'Avisar a Vera' });
    expect(await choice.getAttribute('aria-checked')).toBe('true');
    await guest.getByRole('button', { name: button, exact: true }).tap();
    await asked(guest).waitFor({ state: 'detached' });
    if (permission === 'denied') {
      await guest.getByRole('dialog', { name: 'Notificaciones bloqueadas' }).getByText(/^En los ajustes del navegador/).waitFor();
      await guest.getByRole('button', { name: 'Cerrar' }).tap();
    }
    await ada.getByText('Lo ha rechazado. Si lo enciendes, se le pregunta otra vez.').waitFor();
    expect(await choice.getAttribute('aria-checked')).toBe('false');
    await shot(ada, `rechazado-${permission}`);
    await guest.reload();
    await linked(guest);
    expect(await asked(guest).count()).toBe(0);
    await choice.tap();
    await asked(guest).waitFor();
    await ada.getByText('Aún no ha respondido.').waitFor();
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
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: w.origin, registrationId: await registration, data: JSON.stringify({ title: 'Ada se lo ha puesto', body: 'Collar', tag: 'told' }) });
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, new URL(n.icon).pathname, new URL(n.badge).pathname]));
    await until(async () => (await shown()).length === 1);
    expect(await shown()).toEqual([['Ada se lo ha puesto', 'Collar', '/icon-192.png', '/badge-96.png']]);
    expect((await context.request.get(`${w.origin}/badge-96.png`)).headers()['content-type']).toBe('image/png');
  } finally {
    await chrome.close();
  }
});
