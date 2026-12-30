// What the Android app asks this page for, in the address that it opens.
import { z } from 'zod';
import type { SetUp } from '../cable/match';
import { t } from '../ui/language';

/** A key for this widget, and a word that proves the answer is to its question. */
export type WidgetRequest = { widget: string; state: string; nightly: boolean };

export function widgetRequest(search: string): WidgetRequest | null {
  const query = new URLSearchParams(search);
  const widget = query.get('widget') ?? '', state = query.get('state') ?? '';
  return /^[1-9]\d{0,9}$/.test(widget) && /^[\w-]{16,128}$/.test(state) ? { widget, state, nightly: query.get('app') === 'nightly' } : null;
}

/** Which device is each shocker of the hub on its cable. `state` is a word that proves the answer is to the question of the app. */
export type CableRequest = { state: string; hub: SetUp; phone: string; nightly: boolean };

export function cableRequest(search: string): CableRequest | null {
  const query = new URLSearchParams(search);
  const state = query.get('cable') ?? '', shockers = query.get('shockers') ?? '';
  const name = z.enum(['Next', 'Lite', 'Hub']).catch('Hub').parse(query.get('hub'));
  if (!/^[\w-]{16,128}$/.test(state)) return null;
  const rest = { state, phone: query.get('phone')?.trim().slice(0, 128) || t('Móvil', 'Phone'), nightly: query.get('app') === 'nightly' };
  if (query.get('firmware') === 'openshock') return { ...rest, hub: { firmware: 'openshock', name } };
  if (!/^\d{1,10}(,\d{1,10})*$/.test(shockers)) return null;
  return { ...rest, hub: { firmware: 'pishock', name, shockers: [...new Set(shockers.split(',').map(Number))] } };
}
