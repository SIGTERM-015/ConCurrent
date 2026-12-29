// The notification of the Android app while a device is worn. The app draws it and sends what its buttons say. The
// page only gives it a key, over the channel that Chrome keeps between a site and its own verified app.
import { z } from 'zod';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { forgetHub } from '../api/made';
import { language, t } from '../ui/language';
import { storedJson, storedText } from '../ui/stored';
import { theme, vision } from '../ui/theme';
import { installedIn, noteInstalled } from './update';

/** Which of our apps this page is open in. */
const openIn = storedText('concurrent-app', 'sessionStorage');
/** The language the app draws in. Only an app that can change it says so. */
const spoken = storedText('concurrent-app-language', 'sessionStorage');
/** The same for its colours. */
const coloured = storedText('concurrent-app-colours', 'sessionStorage');
/** This phone has a hub on its cable, so the app has a panel that needs no server. */
const panel = storedText('concurrent-app-offline', 'sessionStorage');

/** What proves to the app that it was this page that asks it to set up a hub. An app that cannot do that gives none. */
const word = storedText('concurrent-app-word', 'sessionStorage');
/** What the app did before it opened this page: the hub that it gave its networks, and the devices that it has on its cable. */
export const fromApp: { hub: string | null; devices: string[] } = { hub: null, devices: [] };

/** An app that can show it opens the page with `?android` and how many it has. Older ones do not, and neither does a browser. */
export function noteApp() {
  const url = new URL(location.href);
  const shown = url.searchParams.get('android');
  const nightly = url.searchParams.get('app') === 'nightly';
  // The set-up of a hub on its cable may be in a tab of its own, and says no more than this of the app.
  if (url.searchParams.has('word')) {
    word.write(url.searchParams.get('word'));
    openIn.write(nightly ? 'nightly' : '1');
  }
  if (shown === null) return;
  const app = installedIn(url.searchParams);
  if (app) noteInstalled(app);
  const speaks = url.searchParams.get('language');
  if (speaks) spoken.write(speaks);
  const colours = url.searchParams.get('colours');
  if (colours) coloured.write(colours);
  panel.write(url.searchParams.get('offline') === '1' ? '1' : null);
  word.write(url.searchParams.get('word'));
  fromApp.hub = url.searchParams.get('hub');
  fromApp.devices = url.searchParams.get('here')?.split(',') ?? [];
  if (fromApp.hub) {
    forgetHub(fromApp.hub);
    // The page that waited may still be there, under this one.
    waiting.write(null);
  }
  for (const name of ['android', 'app', 'version', 'revision', 'language', 'colours', 'offline', 'word', 'hub', 'here']) url.searchParams.delete(name);
  history.replaceState(null, '', url);
  openIn.write(nightly ? 'nightly' : '1');
  // Installed again: what the last one had is gone.
  if (shown === '0') for (const [id, notice] of Object.entries(notices.read())) if (notice) save(id, { ...notice, push: '' });
}
/** The app takes these for itself instead of showing them. */
async function hand(page: ServiceWorkerRegistration, tag: string) {
  await page.showNotification('ConCurrent', { tag, silent: true });
  for (const shown of await page.getNotifications({ tag })) shown.close();
}
/** The notification and the widgets of the app follow the language and the colours chosen here. */
export async function tellLooks() {
  for (const [told, tag, now] of [[spoken, 'app-language', language], [coloured, 'app-colours', vision()]] as const) {
    const has = told.read();
    if (!has || has === now || !inApp() || Notification.permission !== 'granted') continue;
    // First, so that the next change while this one is on its way does not think that the app has it.
    told.write(now);
    await hand(await navigator.serviceWorker.ready, `${tag}~${now}`);
  }
}
export const inNightlyApp = () => openIn.read() === 'nightly';
export const inApp = () => openIn.read() !== null && 'PushManager' in window;

/** A link that only our own app can take. */
export const appIntent = (to: string, nightly: boolean, extras: Record<string, string | number>) => {
  const all = Object.entries(extras).map(([name, value]) => `${typeof value === 'number' ? 'i' : 'S'}.${name}=${encodeURIComponent(value)};`);
  return `intent://${to}#Intent;scheme=concurrent;package=app.concurrent.android${nightly ? '.nightly' : ''};${all.join('')}end`;
};
/** The way into the offline panel, or null without one. Chrome only opens an app from a tap, so it is always a link. */
export const offlineLink = () => (panel.read() ? appIntent('offline', inNightlyApp(), { language, theme: theme(), vision: vision() }) : null);

/** What the app does with the hub on the cable of this phone, each from a tap. Null in an app that does not do it, and without one. */
export const setUpUsb = () => (word.read() ? appIntent('usb', inNightlyApp(), {}) : null);
/** `to` is the address of this page where the steps go on once the hub has its settings. */
export const setUpWifi = (hub: string, secret: string, to: string) => {
  const proof = word.read();
  return proof && appIntent('wifi', inNightlyApp(), { word: proof, server: location.origin, hub, secret, to, language, theme: theme(), vision: vision() });
};
export const canSetUp = () => word.read() !== null;

/** Where these steps wait for a hub with OpenShock that is about to be plugged in. The app opens its own set-up then, in another tab or in this one. */
const waiting = storedJson('concurrent-waits-for-hub', z.object({ at: z.string(), since: z.number() }).nullable(), null);
/** A page that was closed says nothing. */
const WAITS_MS = 600_000;
export function waitForHub(at: string) {
  waiting.write({ at, since: Date.now() });
  return () => void waiting.write(null);
}
export const whereItWaits = () => {
  const now = waiting.read();
  return now && Date.now() - now.since < WAITS_MS ? now.at : null;
};

/** For each device, the key this phone has and where it takes pushes, empty when the app lost it. Null when the person said no. */
const notices = storedJson('concurrent-notices', z.record(z.string(), z.object({ key: z.string(), push: z.string() }).nullable()), {});
type Notice = ReturnType<typeof notices.read>[string];
const save = (id: string, notice: Notice) => notices.write({ ...notices.read(), [id]: notice });
/** As if nobody had been asked, so it is offered again. */
function forget(id: string) {
  const { [id]: _, ...others } = notices.read();
  notices.write(others);
}

/**
 * What the browser lets this page do. It changes by itself: once Chrome hands the notifications to the Android app, the
 * permission that counts is the one of the app, which may have none yet.
 */
export const permission = () => ('Notification' in window ? Notification.permission : 'denied');
export const noticeOn = (device: Device) => !!notices.read()[device.id]?.push && permission() === 'granted';
export const noticeUndecided = (device: Device) => inApp() && notices.read()[device.id] !== null && !noticeOn(device);

const base64url = (key: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(key))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
/** The one subscription of this browser. The owner's notification and the messages of others share it. */
export async function subscribe(api: ApiClient, page: ServiceWorkerRegistration) {
  const applicationServerKey = await api.pushKey();
  const old = await page.pushManager.getSubscription();
  const theirs = old?.options.applicationServerKey;
  if (old && theirs && base64url(theirs) === applicationServerKey) return old;
  await old?.unsubscribe();
  return page.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).catch((error) => {
    // An `AbortError` of ours is an order that was stopped. This one is the service of the browser, out of reach.
    throw error instanceof DOMException && error.name === 'AbortError' ? new ApiError(0, 'push_failed') : error;
  });
}

/** One at a time: the key of each takes the place of the one before, here and in the server. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(act: () => Promise<T>): Promise<T> {
  const mine = turn.then(act, act);
  turn = mine;
  return mine;
}
/** False when the phone does not let the app show notifications. */
export const startNotice = (api: ApiClient, device: Device) => inTurn(() => start(api, device));
async function start(api: ApiClient, device: Device): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') {
    save(device.id, null);
    return false;
  }
  const page = await navigator.serviceWorker.ready;
  const push = (await subscribe(api, page)).endpoint;
  const before = notices.read()[device.id];
  const { id, secret } = await api.createKey(device.id, { name: t('Notificación de Android', 'Android notification'), notice: { push } });
  try {
    // First, so that what the app draws with the key is already in it.
    await tellLooks();
    await hand(page, `worn-key~${device.id}~${secret}`);
  } catch (error) {
    // The app does not have it. The one before is only good if it was for another address.
    await api.revokeKey(device.id, id).catch(() => {});
    if (before?.push === push) forget(device.id);
    throw error;
  }
  save(device.id, { key: id, push });
  // One with another address, which the server does not take for the same phone.
  if (before && before.push !== push) await api.revokeKey(device.id, before.key).catch(() => {});
  return true;
}

/** They do not want it. */
export const refuseNotice = (device: Device) => save(device.id, null);

/** Its key goes, and with it the notification. */
export const endNotice = (api: ApiClient, device: Device) => inTurn(() => end(api, device));
async function end(api: ApiClient, device: Device) {
  const notice = notices.read()[device.id];
  if (notice) await api.revokeKey(device.id, notice.key).catch((error) => { if (error?.status !== 404) throw error; });
  save(device.id, null);
}

/** For who already took it. Browsers change the address of a subscription now and then, and an app installed again has no key. */
export const renewNotice = (api: ApiClient, device: Device) => inTurn(() => renew(api, device));
async function renew(api: ApiClient, device: Device) {
  const notice = notices.read()[device.id];
  if (!notice || !inApp() || permission() !== 'granted') return;
  // An app installed again leaves its old key behind. One that is not there ended, as when the phone was off for a month.
  if (!(await api.keys(device.id)).some((key) => key.id === notice.key)) return forget(device.id);
  const now = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (now?.endpoint !== notice.push) await start(api, device);
}
