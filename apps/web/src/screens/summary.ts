// A permission in one line. Whoever has no account yet reads it too, on the invitation.
import { isOver, type Grant, type InvitationPreview } from '@concurrent/core';
import { allowedModes } from '../api/client';
import { listText, modeLabel, PAUSED, percent } from '../ui/format';
import { t } from '../ui/language';

/** Everything, always. When it ends, whether it is paused and what goes before a shock are other questions. */
export const FULL: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 100,
  maxDuration: null,
  cooldown: 0,
  games: true,
  webhooks: false,
};
export const isFull = ({ webhooks: _, expiresAt: __, paused: ___, warn: ____, schedule, ...grant }: Grant, full = FULL) =>
  !schedule && (Object.keys(grant) as (keyof typeof grant)[]).every((key) => grant[key] === full[key]);

export function summary({ grant }: { grant: Grant | null }): string {
  if (!grant) return t('Sin permiso', 'No permission');
  if (isOver(grant)) return t('Permiso caducado', 'Permission expired');
  if (grant.paused) return PAUSED;
  if (isFull(grant)) return t('Todo, sin límites', 'Everything, no limits');
  const modes = allowedModes({ grant, owner: false }).map((mode) => modeLabel[mode].toLowerCase());
  if (!modes.length) return grant.view ? t('Solo mirar', 'View only') : t('Nada', 'Nothing');
  const list = listText(modes);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}, ${t('hasta', 'up to')} ${percent(grant.maxIntensity)}`;
}
/** What an invitation offers, a line for the devices with the general permission and one for each of the others. */
export function offers({ devices, grant, own }: Pick<InvitationPreview, 'devices' | 'grant' | 'own'>) {
  const general = [...devices];
  // Two may have the same name, and each one of these is about one of them.
  for (const { device } of own) general.splice(general.indexOf(device), 1);
  return [...(general.length ? [{ names: general, grant }] : []), ...own.map(({ device, grant }) => ({ names: [device], grant }))].map(
    ({ names, grant }) => `${listText(names)}. ${summary({ grant })}.`,
  );
}
