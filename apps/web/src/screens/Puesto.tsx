import type { Device, DeviceChange } from '../api/client';
import { untilTime } from '../ui/format';
import { t } from '../ui/language';
import { Sheet } from '../ui/sheet';

const BREAK_MS = 10 * 60_000;
/** Ten more minutes of pause, or the first ten. */
export const later = ({ pausedUntil }: Device): { pausedUntil: string } => ({
  pausedUntil: new Date(Math.max(Date.now(), pausedUntil ? Date.parse(pausedUntil) : 0) + BREAK_MS).toISOString(),
});

type Props = { device: Device; onChange: (change: DeviceChange) => void; onClose: () => void };

/** What the light opens for the owner while they wear the device: hold the others back for a while, or take it off. */
export function Puesto({ device, onChange, onClose }: Props) {
  const { paused, pausedUntil } = device;
  const next = later(device);
  const row = (title: string, detail: string, change: DeviceChange) => (
    <button class="row" onClick={() => (onChange(change), onClose())}>
      <span class="text">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
    </button>
  );
  return (
    <Sheet title={device.name} onClose={onClose}>
      <div class="rows">
        {!paused && row(t('Pausar 10 min', 'Pause 10 min'), t(`Hasta ${untilTime(next.pausedUntil)} solo podrás usarlo tú.`, `Until ${untilTime(next.pausedUntil)} only you can use it.`), next)}
        {pausedUntil && row(t('10 min más', '10 more min'), t(`En pausa hasta ${untilTime(next.pausedUntil)}.`, `Paused until ${untilTime(next.pausedUntil)}.`), next)}
        {paused && row(t('Reanudar', 'Resume'), t('Los demás pueden volver a usarlo.', 'The others can use it again.'), { paused: false })}
        {row(t('Me lo quito', 'Take it off'), t('Nadie puede enviar nada hasta que te lo pongas.', 'Nobody can send anything until you put it on.'), { worn: false })}
      </div>
    </Sheet>
  );
}
