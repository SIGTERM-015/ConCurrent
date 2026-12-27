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
    await ada.getByText('No los tiene activados.').waitFor();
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

it('can be turned off in the account, and signing out takes the browser away', async () => {
  const device = world();
  w.members.find((m) => m.userId === 'vera').told = { [device.id]: true };
  const page = await vera();
  await page.getByRole('button', { name: 'Activar' }).tap();
  await until(() => w.pushes.length === 1);
  const account = () => page.getByRole('button', { name: 'Tu cuenta' }).tap();
  await account();
  await page.getByRole('button', { name: /^Quitar los avisos/ }).tap();
  await until(() => w.pushes.length === 0);
  await page.getByRole('button', { name: /^Activar los avisos/ }).tap();
  await until(() => w.pushes.length === 1);
  // The server forgot it. The next visit gives it again.
  w.pushes = [];
  await page.reload();
  await until(() => w.pushes.length === 1);
  await account();
  await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
  await until(() => w.pushes.length === 0);
});

it('does not ask twice who said no', async () => {
  const device = world();
  w.members.find((m) => m.userId === 'vera').told = { [device.id]: true };
  const page = await vera();
  await page.getByRole('button', { name: 'No', exact: true }).tap();
  await asked(page).waitFor({ state: 'detached' });
  await page.reload();
  await linked(page);
  expect(await asked(page).count()).toBe(0);
  const refused = await vera('denied');
  await refused.getByRole('button', { name: 'Activar' }).tap();
  await refused.getByRole('dialog', { name: 'Notificaciones bloqueadas' }).waitFor();
  await refused.getByText(/^En los ajustes del navegador/).waitFor();
  expect(w.pushes).toEqual([]);
});

it('asks again who had said yes when the permission is gone', async () => {
  const device = world();
  w.members.find((m) => m.userId === 'vera').told = { [device.id]: true };
  const page = await vera('default');
  await page.evaluate(() => localStorage.setItem('concurrent-told', 'vera on'));
  await page.reload();
  await asked(page).waitFor();
  const blocked = await vera('denied');
  await blocked.evaluate(() => localStorage.setItem('concurrent-told', 'vera on'));
  await blocked.reload();
  await linked(blocked);
  expect(await asked(blocked).count()).toBe(0);
  await blocked.getByRole('button', { name: 'Tu cuenta' }).tap();
  await blocked.getByRole('button', { name: /^Activar los avisos/ }).waitFor();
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
