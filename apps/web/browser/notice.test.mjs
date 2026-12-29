import { expect, it } from 'vitest';
import { linked, open, PHONE, shot, until, w, fits } from './harness.mjs';

// Only an Android phone has the app and its push service. This stands in for both.
const app = (permission) => `(() => {
  if (self !== top) return;
  const shown = window.__shown = [];
  let endpoint = localStorage.getItem('__endpoint');
  Notification.requestPermission = async () => '${permission}';
  Object.defineProperty(Notification, 'permission', { get: () => '${permission}' });
  const options = { applicationServerKey: Uint8Array.from(atob('BPush+++'), (c) => c.charCodeAt(0)).buffer };
  const pushManager = {
    getSubscription: async () => endpoint && { endpoint, options, unsubscribe: async () => (endpoint = null) },
    subscribe: async () => (localStorage.setItem('__endpoint', endpoint = 'https://fcm.googleapis.com/fcm/send/one'), { endpoint }),
  };
  const page = { pushManager, showNotification: async (title, o) => void shown.push(o.tag), getNotifications: async () => [] };
  Object.defineProperty(navigator.serviceWorker, 'ready', { get: async () => page });
})();`;
const keys = () => w.hits('POST', /\/keys$/).map((r) => r.body);
const light = (page) => page.locator('button.link').click();
const row = (page, name) => page.getByRole('button', { name });
const openApp = (permission = 'granted', path = '/?android=0') => open(PHONE, { path, init: app(permission) });
const tags = (page) => page.evaluate(() => window.__shown);

it('gives the app a key for its notification the first time the device is put on, and takes it back', async () => {
  const { device } = w.seed();
  const page = await openApp();
  await linked(page);
  expect(new URL(page.url()).search).toBe('');
  await light(page);
  await row(page, /^Me lo quito/).click();
  await row(page, 'Me lo pongo').click();
  await linked(page);
  await until(() => keys().length === 1);
  expect(keys()).toEqual([{ name: 'Notificación de Android', notice: { push: 'https://fcm.googleapis.com/fcm/send/one' } }]);
  await until(async () => (await tags(page)).length === 1);
  expect((await tags(page))[0]).toMatch(new RegExp(`^worn-key~${device.id}~ck_[\\w-]{43}$`));
  await light(page);
  await row(page, /^Quitar la notificación/).waitFor();
  await page.waitForTimeout(150);
  await shot(page, 'notification-phone');
  await row(page, /^Quitar la notificación/).click();
  await until(() => w.keys.length === 0);
  // They said no, so putting it on does not ask again.
  await light(page);
  await row(page, /^Notificación en este móvil/).waitFor();
  await row(page, /^Me lo quito/).click();
  await row(page, 'Me lo pongo').click();
  await linked(page);
  await page.waitForTimeout(200);
  expect(keys().length).toBe(1);
});

it('turns it on from the light, and makes another key when the app was installed again', async () => {
  w.seed();
  const page = await openApp();
  await linked(page);
  await light(page);
  await row(page, /^Notificación en este móvil/).click();
  await until(() => w.keys.length === 1);
  const [first] = w.keys;
  await page.goto(w.origin + '/?android=1');
  await linked(page);
  await light(page);
  await row(page, /^Quitar la notificación/).waitFor();
  await page.goto(w.origin + '/?android=0');
  await linked(page);
  // They took it before, so it needs no other yes.
  await until(() => keys().length === 2 && w.keys.length === 1);
  expect(w.keys[0].id).not.toBe(first.id);
});

it('is offered again when its key ended, and makes none by itself', async () => {
  w.seed();
  const page = await openApp();
  await linked(page);
  await light(page);
  await row(page, /^Notificación en este móvil/).click();
  await until(() => w.keys.length === 1);
  w.keys = [];
  await page.goto(w.origin + '/?android=1');
  await linked(page);
  await page.getByText('Ten una notificación mientras lo llevas puesto.').waitFor();
  expect(keys().length).toBe(1);
  await page.getByRole('button', { name: 'Activar' }).click();
  await until(() => w.keys.length === 1);
});

it('offers it to who already wears the device, and again when the app lacks the permission', async () => {
  const { device } = w.seed();
  const strip = (page) => page.getByText('Ten una notificación mientras lo llevas puesto.');
  const page = await openApp();
  await strip(page).waitFor();
  await page.waitForTimeout(150);
  await shot(page, 'notification-offered');
  await fits(page);
  await page.getByRole('button', { name: 'Activar' }).click();
  await until(() => w.keys.length === 1);
  await strip(page).waitFor({ state: 'detached' });
  // Chrome gave way to an app that has not been allowed anything.
  const lacking = await openApp('default', '/?android=1');
  await lacking.evaluate((id) => localStorage.setItem('concurrent-notices', JSON.stringify({ [id]: { key: 'k', push: 'p' } })), device.id);
  await lacking.reload();
  await strip(lacking).waitFor();
  await lacking.getByRole('button', { name: 'No', exact: true }).click();
  await strip(lacking).waitFor({ state: 'detached' });
  await lacking.reload();
  await linked(lacking);
  expect(await strip(lacking).count()).toBe(0);
});

it('tells the app the language chosen in the page, once, and only an app that asks for it', async () => {
  w.seed();
  const page = await openApp('granted', '/?android=1&language=en');
  await linked(page);
  await until(async () => (await tags(page)).length === 1);
  expect(await tags(page)).toEqual(['app-language~es']);
  expect(new URL(page.url()).search).toBe('');
  await page.reload();
  await linked(page);
  await page.waitForTimeout(200);
  expect(await tags(page)).toEqual([]);
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('button', { name: 'English' }).click();
  await until(async () => (await tags(page))?.[0] === 'app-language~en');
  const older = await openApp('granted', '/?android=1');
  await linked(older);
  await older.waitForTimeout(200);
  expect(await tags(older)).toEqual([]);
});

it('tells the app the colours chosen in the page, without loading it again', async () => {
  w.seed();
  const page = await openApp('granted', '/?android=1&language=es&colours=normal');
  await linked(page);
  expect(new URL(page.url()).search).toBe('');
  expect(await tags(page)).toEqual([]);
  await page.getByRole('button', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: /^Accesibilidad/ }).click();
  await page.getByRole('button', { name: /^Daltonismo/ }).click();
  await until(async () => (await tags(page)).length === 1);
  await page.getByRole('link', { name: 'Tu cuenta' }).click();
  await page.getByRole('link', { name: /^Aspecto/ }).click();
  await page.getByRole('button', { name: 'Oscuro' }).click();
  await page.waitForTimeout(200);
  expect(await tags(page)).toEqual(['app-colours~cvd']);
});

it('says so when the phone does not allow it, and offers nothing in a browser', async () => {
  w.seed();
  const page = await openApp('denied');
  await linked(page);
  await light(page);
  await row(page, /^Notificación en este móvil/).click();
  await page.getByRole('dialog', { name: 'Notificaciones bloqueadas' }).waitFor();
  await page.getByText(/^Reinicia el móvil/).waitFor();
  await page.waitForTimeout(150);
  await shot(page, 'blocked');
  expect(keys()).toEqual([]);
  const browser = await openApp('granted', '/');
  await linked(browser);
  await light(browser);
  await row(browser, /^Me lo quito/).waitFor();
  expect(await row(browser, /otificación/).count()).toBe(0);
});

it('leaves one key however many times it is turned on, also when the app or the network fail half way', async () => {
  const { device } = w.seed();
  const page = await openApp();
  await linked(page);
  // The app does not take it: Chrome refuses to show what the page hands over.
  await page.evaluate(async () => {
    const at = await navigator.serviceWorker.ready;
    window.__show = at.showNotification;
    at.showNotification = async () => { throw new TypeError('No notification permission'); };
  });
  for (let i = 1; i <= 3; i++) {
    await light(page);
    await row(page, /^Notificación en este móvil/).click();
    await until(() => keys().length === i);
    await page.waitForTimeout(150);
  }
  expect(w.keys.length).toBeLessThanOrEqual(1);
  await page.evaluate(async () => ((await navigator.serviceWorker.ready).showNotification = window.__show));
  // The browser forgot what it had, as when somebody clears its data.
  await page.evaluate(() => localStorage.removeItem('concurrent-notices'));
  await page.reload();
  await linked(page);
  await light(page);
  await row(page, /^Notificación en este móvil/).click();
  await until(() => keys().length === 4);
  await page.waitForTimeout(150);
  expect(w.keys.map((key) => key.deviceId)).toEqual([device.id]);
});
