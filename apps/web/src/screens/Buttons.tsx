import type { DeviceKeyView } from '@concurrent/core';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { t } from '../ui/language';
import { Row } from '../ui/row';
import { useShell } from '../ui/shell';
import { nameOf, type Who } from './Person';

/** The addresses that send to these devices from the shortcuts of a phone, to take them back. An owner sees everybody's, and whose each one is. */
export function Buttons({ api, devices, keys, people, onChanged }: { api: ApiClient; devices: readonly Device[]; keys: readonly DeviceKeyView[]; people: readonly Who[]; onChanged: () => Promise<void> }) {
  const { toast } = useShell();
  const revoke = async (key: DeviceKeyView) => {
    try {
      await api.revokeKey(key.deviceId, key.id);
    } catch (error) {
      toast(explain(error));
    }
    await onChanged();
  };
  return (
    <div class="rows">
      {keys.map((key) => {
        const who = people.find((one) => one.userId === key.userId);
        const note = [who && t(`De ${nameOf(who)}`, nameOf(who)), devices.length > 1 && devices.find((d) => d.id === key.deviceId)?.name].filter(Boolean).join(' · ');
        return (
          <Row
            key={key.id}
            title={key.name}
            note={note}
            control={
              <button class="quiet" aria-label={`${t('Quitar', 'Remove')} ${key.name}`} onClick={() => void revoke(key)}>
                {t('Quitar', 'Remove')}
              </button>
            }
          />
        );
      })}
    </div>
  );
}
