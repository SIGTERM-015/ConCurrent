// The screens that Control does not draw. The page opens without them, and gets them once it is quiet.
import { whenIdle } from '../ui/idle';
import { later } from '../ui/later';
import type { Page } from '../ui/screen';

export const Access = later(() => import('./Access').then((m) => m.Access));
export const Account = later(() => import('./Account').then((m) => m.Account));
export const Add = later(() => import('./Add').then((m) => m.Add));
export const Devices = later(() => import('./Devices').then((m) => m.Devices));
export const Integrations = later(() => import('./Integrations').then((m) => m.Integrations));
export const OneBand = later(() => import('./Devices').then((m) => m.OneBand));
export const OneDevice = later(() => import('./OneDevice').then((m) => m.OneDevice));
export const OneProgram = later(() => import('./OneProgram').then((m) => m.OneProgram));
export const Uses = later(() => import('./History').then((m) => m.Uses));
// Pages of their own, which App does not open.
export const Authorize = later(() => import('./Authorize').then((m) => m.Authorize));
export const Cable = later(() => import('./Cable').then((m) => m.Cable));
export const HubInApp = later(() => import('./HubInApp').then((m) => m.HubInApp));
export const Legal = later(() => import('./Legal').then((m) => m.Legal));
export const Widget = later(() => import('./Widget').then((m) => m.Widget));

/** The ones that somebody can go to from Control, one at a time, so that each is there when it is opened. `asked` is the one that the page opens with. */
export function getReady(asked: Page, offline: boolean, busy: () => boolean) {
  const screens = offline ? [Account] : [Devices, Access, Account, OneDevice, Uses, Integrations, OneBand, OneProgram, Add];
  // One that does not come now does when it is opened.
  if (asked !== 'Control') void { Access, Account, Devices }[asked].load().catch(() => {});
  let over = false;
  const next = () => {
    if (over || !screens.length) return;
    // Never under a finger.
    if (busy()) return void setTimeout(next, 1000);
    void screens.shift()!.load().catch(() => {}).then(() => whenIdle(next));
  };
  whenIdle(next);
  return () => void (over = true);
}
