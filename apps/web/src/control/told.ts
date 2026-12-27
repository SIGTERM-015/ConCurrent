// Being told when somebody puts their device on. They choose whom to tell, and each person takes it or not, for each
// browser they use.
import type { ApiClient } from '../api/client';
import { language } from '../ui/language';
import { subscribe } from './notice';

const TOLD_KEY = 'concurrent-told';
/** What this person said on this browser. Null is nothing yet. Another account here is asked again. */
export type Taking = 'on' | 'off' | null;

export function takingOf(userId: string): Taking {
  const [who, what] = (localStorage.getItem(TOLD_KEY) ?? '').split(' ');
  return who === userId && (what === 'on' || what === 'off') ? what : null;
}
const say = (userId: string, what: 'on' | 'off') => localStorage.setItem(TOLD_KEY, `${userId} ${what}`);

export const canTake = () => 'PushManager' in window && 'serviceWorker' in navigator;
/** Safari on an iPhone only has notifications for a page on the home screen. */
export const needsHomeScreen = () => !canTake() && /iPhone|iPad/.test(navigator.userAgent);

const give = async (api: ApiClient) => {
  const subscription = await subscribe(api, await navigator.serviceWorker.ready);
  const { endpoint, keys } = subscription.toJSON();
  await api.takePushes({ endpoint: endpoint!, keys: { p256dh: keys!.p256dh!, auth: keys!.auth! }, language });
};

/** False when the browser does not let it. */
export async function take(api: ApiClient, userId: string): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') {
    say(userId, 'off');
    return false;
  }
  await give(api);
  say(userId, 'on');
  return true;
}

export async function leaveOut(api: ApiClient, userId: string) {
  if (takingOf(userId) === 'on') await forget(api);
  say(userId, 'off');
}

/** Takes this browser off the account, as when signing out. */
export async function forget(api: ApiClient) {
  const now = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (now) await api.dropPushes(now.endpoint);
}

/** Browsers change their address now and then, and the server forgets the ones that ended. */
export async function renewTaking(api: ApiClient, userId: string) {
  if (canTake() && takingOf(userId) === 'on' && Notification.permission === 'granted') await give(api);
}
