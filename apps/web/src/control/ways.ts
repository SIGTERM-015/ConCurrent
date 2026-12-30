// The ways that a device can still get, and where the steps of each begin.
import type { DriverKind } from '@concurrent/core';
import type { ApiClient, Device } from '../api/client';
import { canPlug, computer } from '../cable/computer';
import { has } from '../cable/match';
import { BRIDGE, OPENSHOCK_APP, wayLabel } from '../ui/format';
import { t } from '../ui/language';
import { hrefTo } from '../ui/screen';
import { inApp } from './notice';
import { installed } from './update';

/** The first Android app that takes a hub with each firmware on its USB. One that somebody built does not say which it is. */
const CABLE_APP: Record<DriverKind, number> = { pishock: 19, openshock: 21 };

const onPhone = (kind: DriverKind) => inApp() && (installed()?.revision ?? Infinity) >= CABLE_APP[kind];
const canUsb = (api: ApiClient, kind: DriverKind) => api.kind === 'http' && (canPlug() || onPhone(kind));

type Way = { at: string; label: string };
/** The ways that a hub with this firmware can have. A device only gets those that it lacks. */
export function waysFor(api: ApiClient, kind: DriverKind, device?: Device): Way[] {
  const usb = canUsb(api, kind) && !(device && computer.keys.some((key) => key.device === device.id));
  const account = !device || !has(device, 'wifi');
  return [
    ...(account && kind === 'openshock' && api.kind === 'http' ? [{ at: 'hub', label: BRIDGE }] : []),
    ...(usb ? [{ at: 'usb', label: wayLabel.usb }] : []),
    ...(!account ? [] : kind === 'pishock' ? [{ at: 'wifi', label: wayLabel.wifi }] : [{ at: 'wifi', label: OPENSHOCK_APP }, { at: 'server', label: t('Otro servidor', 'Another server') }]),
  ];
}
/** With one way there is nothing to choose, so its step comes at once. */
export const waysHref = (base: readonly string[], ways: readonly Way[]) => hrefTo(...base, ...(ways.length === 1 ? [ways[0]!.at] : []));
