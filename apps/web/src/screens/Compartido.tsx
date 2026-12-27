import type { Device } from '../api/client';
import { canTake, needsHomeScreen } from '../control/told';
import { t } from '../ui/language';
import { Switch } from './Acceso';

type Props = {
  /** The devices of others that this person may use. */
  devices: Device[];
  /** Whether this browser takes notifications. */
  here: boolean;
  onTake: (device: Device, on: boolean) => Promise<void>;
};

/** Who shared a device with this person, and whether to hear from them when they put it on. */
export function Compartido({ devices, here, onTake }: Props) {
  return (
    <>
      <h2 class="section-title">{t('Compartido contigo', 'Shared with you')}</h2>
      <div class="rows">
        {devices.map((device) => {
          const who = device.ownerName ?? t('Sin nombre', 'No name');
          const on = device.takes === true && here;
          return (
            <div class="row" key={device.id}>
              <span class="text">
                <strong>{who}</strong>
                <small>
                  {device.name} · {tellText(device, on)}
                </small>
              </span>
              {device.told && canTake() && <Switch label={t(`Avisos de ${who}`, `Notifications from ${who}`)} on={on} onTurn={(next) => onTake(device, next)} />}
            </div>
          );
        })}
      </div>
    </>
  );
}

function tellText({ told }: Device, on: boolean) {
  if (!told) return t('No te avisa cuando se lo pone', 'Does not tell you when they put it on');
  if (needsHomeScreen()) return t('Para recibir sus avisos, añade ConCurrent a tu pantalla de inicio', 'To get their notifications, add ConCurrent to your home screen');
  if (!canTake()) return t('Este navegador no admite avisos', 'This browser has no notifications');
  return on ? t('Te avisa cuando se lo pone', 'Tells you when they put it on') : t('Avisos apagados', 'Notifications off');
}
