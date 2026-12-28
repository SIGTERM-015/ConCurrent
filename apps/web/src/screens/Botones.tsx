import type { DeviceKeyView } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { noticeGone } from '../control/notice';
import { t } from '../ui/language';
import { useShell } from '../ui/shell';

/** The buttons, widgets and phone notifications that send to this device, to take them back. The owner sees everybody's. */
export function Botones({ api, device, whose }: { api: ApiClient; device: Device; whose?: (userId: string) => string | undefined }) {
  const { toast } = useShell();
  const [keys, setKeys] = useState<DeviceKeyView[]>([]);
  const load = () => api.keys(device.id).then((all) => setKeys(all.filter((key) => !key.cable)), (error) => toast(explain(error)));
  useEffect(() => void load(), [device]);
  const revoke = async (key: DeviceKeyView) => {
    try {
      await api.revokeKey(device.id, key.id);
      noticeGone(device, key.id);
    } catch (error) {
      toast(explain(error));
    }
    await load();
  };
  if (!keys.length) return null;
  return (
    <>
      <h2 class="section-title">{t('Botones y widgets', 'Buttons and widgets')}</h2>
      <div class="rows">
        {keys.map((key) => {
          const who = whose?.(key.userId);
          return (
            <div class="row" key={key.id}>
              <span class="text">
                <strong>{key.name}</strong>
                {who && <small>{t(`De ${who}`, who)}</small>}
              </span>
              <button class="quiet" aria-label={`${t('Quitar', 'Remove')} ${key.name}`} onClick={() => void revoke(key)}>
                {t('Quitar', 'Remove')}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
