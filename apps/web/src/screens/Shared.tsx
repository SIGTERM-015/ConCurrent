import type { Device } from '../api/client';
import { canTake, needsHomeScreen } from '../control/told';
import { NO_NAME } from '../ui/format';
import { t } from '../ui/language';
import { Row } from '../ui/row';
import { Switch } from '../ui/switch';

type Props = {
  /** The devices of others that this person may use. */
  devices: Device[];
  /** Whether this browser takes notifications. */
  here: boolean;
  onTake: (device: Device, on: boolean) => Promise<void>;
};

/** Who shared a device with this person, and whether to hear from them when they put it on. */
export function Shared({ devices, here, onTake }: Props) {
  return (
    <>
      <h2 class="section-title">{t('Compartido contigo', 'Shared with you')}</h2>
      <div class="rows">
        {devices.map((device) => {
          const who = device.ownerName ?? NO_NAME;
          const on = device.takes === true && here;
          return (
            <Row
              key={device.id}
              title={who}
              note={[device.name, tellText(device, on)].filter(Boolean).join(' · ')}
              control={device.told && canTake() && <Switch label={t(`Avisos de ${who}`, `Notifications from ${who}`)} on={on} onTurn={(next) => onTake(device, next)} />}
            />
          );
        })}
      </div>
    </>
  );
}

function tellText({ told }: Device, on: boolean) {
  if (!told) return '';
  if (needsHomeScreen()) return t('Para recibir sus avisos, añade ConCurrent a tu pantalla de inicio', 'To get their notifications, add ConCurrent to your home screen');
  if (!canTake()) return t('Este navegador no admite avisos', 'This browser has no notifications');
  return on ? t('Avisos', 'Notifications') : t('Avisos apagados', 'Notifications off');
}
