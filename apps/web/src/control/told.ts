// Being told when somebody puts their device on. They choose whom to tell and each person answers, which the server
// keeps. Here is whether this browser takes the notifications.
import type { ApiClient } from '../api/client';
import { language } from '../ui/language';
import { storedText } from '../ui/stored';
import { permission, subscribe } from './notice';

const told = storedText('concurrent-told');
/** What this person said on this browser. Null is nothing yet. Another account here is asked again. */
export type Taking = 'on' | 'off' | null;

function saidBy(userId: string): Taking {
  const [who, what] = (told.read() ?? '').split(' ');
  return who === userId && (what === 'on' || what === 'off') ? what : null;
}
/** A yes lasts as long as the permission. When that has to be given again, so has the yes. */
export function takingOf(userId: string): Taking {
  const said = saidBy(userId);
  if (said !== 'on' || permission() === 'granted') return said;
  return permission() === 'default' ? null : 'off';
}
/** Whether the server may still have this browser for this person. */
export const given = (userId: string) => saidBy(userId) === 'on';
const say = (userId: string, what: 'on' | 'off') => told.write(`${userId} ${what}`);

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
  if (given(userId)) await forget(api);
  say(userId, 'off');
}

/** Takes this browser off the account, as when signing out. */
export async function forget(api: ApiClient) {
  const now = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (now) await api.dropPushes(now.endpoint);
}

/** Browsers change their address now and then, and the server forgets the ones that ended. */
export async function renewTaking(api: ApiClient, userId: string) {
  if (canTake() && takingOf(userId) === 'on') await give(api);
}
