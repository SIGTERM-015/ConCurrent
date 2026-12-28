// The notification of the Android app while a device is worn. The app draws it and sends what its buttons say. The
// page only gives it a key, over the channel that Chrome keeps between a site and its own verified app.
import type { ApiClient, Device } from '../api/client';
import { language, t } from '../ui/language';
import { theme } from '../ui/theme';
import { installedIn, noteInstalled } from './update';

const APP_KEY = 'concurrent-app';
/** The language the app draws in. Only an app that can change it says so. */
const LANGUAGE_KEY = 'concurrent-app-language';
const NOTICES_KEY = 'concurrent-notices';
/** This phone has a hub on its cable, so the app has a panel that needs no server. */
const OFFLINE_KEY = 'concurrent-app-offline';

/** An app that can show it opens the page with `?android` and how many it has. Older ones do not, and neither does a browser. */
export function noteApp() {
  const url = new URL(location.href);
  const shown = url.searchParams.get('android');
  if (shown === null) return;
  const nightly = url.searchParams.get('app') === 'nightly';
  const app = installedIn(url.searchParams);
  if (app) noteInstalled(app);
  const speaks = url.searchParams.get('language');
  if (speaks) sessionStorage.setItem(LANGUAGE_KEY, speaks);
  if (url.searchParams.get('offline') === '1') sessionStorage.setItem(OFFLINE_KEY, '1');
  else sessionStorage.removeItem(OFFLINE_KEY);
  for (const name of ['android', 'app', 'version', 'revision', 'language', 'offline']) url.searchParams.delete(name);
  history.replaceState(null, '', url);
  sessionStorage.setItem(APP_KEY, nightly ? 'nightly' : '1');
  // Installed again: what the last one had is gone.
  if (shown === '0') for (const [id, notice] of Object.entries(saved())) if (notice) save(id, { ...notice, push: '' });
}
/** The app takes these for itself instead of showing them. */
async function hand(page: ServiceWorkerRegistration, tag: string) {
  await page.showNotification('ConCurrent', { tag, silent: true });
  for (const shown of await page.getNotifications({ tag })) shown.close();
}
/** The notification and the widgets of the app follow the language chosen here. */
export async function tellLanguage() {
  const speaks = sessionStorage.getItem(LANGUAGE_KEY);
  if (!speaks || speaks === language || !inApp() || Notification.permission !== 'granted') return;
  await hand(await navigator.serviceWorker.ready, `app-language~${language}`);
  sessionStorage.setItem(LANGUAGE_KEY, language);
}
export const inNightlyApp = () => sessionStorage.getItem(APP_KEY) === 'nightly';
export const inApp = () => sessionStorage.getItem(APP_KEY) !== null && 'PushManager' in window;

/** A link that only our own app can take. */
export const appIntent = (to: string, nightly: boolean, extras: Record<string, string | number>) => {
  const all = Object.entries(extras).map(([name, value]) => `${typeof value === 'number' ? 'i' : 'S'}.${name}=${encodeURIComponent(value)};`);
  return `intent://${to}#Intent;scheme=concurrent;package=app.concurrent.android${nightly ? '.nightly' : ''};${all.join('')}end`;
};
/** The way into the offline panel, or null without one. Chrome only opens an app from a tap, so it is always a link. */
export const offlineLink = () => (sessionStorage.getItem(OFFLINE_KEY) ? appIntent('offline', inNightlyApp(), { language, theme: theme() }) : null);

/** For each device, the key this phone has and where it takes pushes, empty when the app lost it. Null when the person said no. */
type Notices = Record<string, { key: string; push: string } | null>;
function saved(): Notices {
  try {
    return (JSON.parse(localStorage.getItem(NOTICES_KEY) ?? '{}') as Notices | null) ?? {};
  } catch {
    return {};
  }
}
const save = (id: string, notice: Notices[string]) => localStorage.setItem(NOTICES_KEY, JSON.stringify({ ...saved(), [id]: notice }));

/**
 * What the browser lets this page do. It changes by itself: once Chrome hands the notifications to the Android app, the
 * permission that counts is the one of the app, which may have none yet.
 */
export const permission = () => ('Notification' in window ? Notification.permission : 'denied');
export const noticeOn = (device: Device) => !!saved()[device.id]?.push && permission() === 'granted';
export const noticeUndecided = (device: Device) => inApp() && saved()[device.id] !== null && !noticeOn(device);

const base64url = (key: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(key))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
/** The one subscription of this browser. The owner's notification and the messages of others share it. */
export async function subscribe(api: ApiClient, page: ServiceWorkerRegistration) {
  const applicationServerKey = await api.pushKey();
  const old = await page.pushManager.getSubscription();
  const theirs = old?.options.applicationServerKey;
  if (old && theirs && base64url(theirs) === applicationServerKey) return old;
  await old?.unsubscribe();
  return page.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
}

/** False when the phone does not let the app show notifications. */
export async function startNotice(api: ApiClient, device: Device): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') {
    save(device.id, null);
    return false;
  }
  const page = await navigator.serviceWorker.ready;
  const push = (await subscribe(api, page)).endpoint;
  const before = saved()[device.id];
  const { id, secret } = await api.createKey(device.id, { name: t('Notificación de Android', 'Android notification'), notice: { push } });
  // First, so that what the app draws with the key is already in it.
  await tellLanguage();
  await hand(page, `worn-key~${device.id}~${secret}`);
  save(device.id, { key: id, push });
  if (before) await api.revokeKey(device.id, before.key).catch(() => {});
  return true;
}

/** They do not want it. */
export const refuseNotice = (device: Device) => save(device.id, null);

/** Somebody took this key back. If it was the one of this phone, that is a no, and it does not ask for another. */
export const noticeGone = (device: Device, key: string) => saved()[device.id]?.key === key && save(device.id, null);

/** Its key goes, and with it the notification. */
export async function endNotice(api: ApiClient, device: Device) {
  const notice = saved()[device.id];
  if (notice) await api.revokeKey(device.id, notice.key).catch((error) => { if (error?.status !== 404) throw error; });
  save(device.id, null);
}

/** For who already took it. Browsers change the address of a subscription now and then, and an app installed again has no key. */
export async function renewNotice(api: ApiClient, device: Device) {
  const notice = saved()[device.id];
  if (!notice || !inApp() || permission() !== 'granted') return;
  // An app installed again leaves its old key behind. One that is not there was taken back, here or on another phone.
  if (!(await api.keys(device.id)).some((key) => key.id === notice.key)) return void noticeGone(device, notice.key);
  const now = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (now?.endpoint !== notice.push) await startNotice(api, device);
}
