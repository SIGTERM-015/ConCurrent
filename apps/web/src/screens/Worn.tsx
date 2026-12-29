import type { DeviceChange, WornChange } from '@concurrent/core';
import { useState } from 'preact/hooks';
import type { Device } from '../api/client';
import { inApp, noticeOn } from '../control/notice';
import { CheckRow } from '../ui/check';
import { untilText } from '../ui/format';
import { t } from '../ui/language';
import { Row } from '../ui/row';
import { Sheet } from '../ui/sheet';

const BREAK_MS = 10 * 60_000;
/** Ten more minutes of pause, or the first ten. */
export const later = ({ pausedUntil }: Device): { pausedUntil: string } => ({
  pausedUntil: new Date(Math.max(Date.now(), pausedUntil ? Date.parse(pausedUntil) : 0) + BREAK_MS).toISOString(),
});

type Props = {
  device: Device;
  /** All the ones of this person, this one too. */
  mine: Device[];
  onChange: (change: DeviceChange) => void;
  onPutOn: () => void;
  /** Closes the sheet once it is done. */
  onWear: (change: WornChange) => Promise<void>;
  onNotice: (on: boolean) => void;
  onClose: () => void;
};

/** What the light opens for the owner: hold the others back for a while, take it off or put it on, and the same for several at once. */
export function Worn({ device, mine, onChange, onPutOn, onWear, onNotice, onClose }: Props) {
  const { worn, paused, pausedUntil } = device;
  const next = later(device);
  const until = untilText(next.pausedUntil);
  const row = (title: string, note: string | null, act: () => void) => <Row title={title} note={note} onTap={() => (act(), onClose())} />;
  return (
    <Sheet title={device.name} onClose={onClose}>
      <div class="rows">
        {worn && !paused && row(t('Pausar 10 min', 'Pause 10 min'), until, () => onChange(next))}
        {worn && pausedUntil && row(t('10 min más', '10 more min'), until, () => onChange(next))}
        {worn && paused && row(t('Reanudar', 'Resume'), null, () => onChange({ paused: false }))}
        {worn ? row(t('Me lo quito', 'Take it off'), null, () => onChange({ worn: false })) : row(t('Me lo pongo', "I'm wearing it"), null, onPutOn)}
        {worn &&
          inApp() &&
          (noticeOn(device) ? row(t('Quitar la notificación', 'Remove the notification'), null, () => onNotice(false)) : row(t('Notificación en este móvil', 'Notification on this phone'), null, () => onNotice(true)))}
      </div>
      {mine.length > 1 && <Several mine={mine} onWear={onWear} />}
    </Sheet>
  );
}

/** Several at once: what is marked is what will be worn. */
function Several({ mine, onWear }: Pick<Props, 'mine' | 'onWear'>) {
  /** Only what this person touched. The rest stays as it is, also when it changes meanwhile. */
  const [marked, mark] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const changed = mine.filter((d) => (marked[d.id] ?? d.worn) !== d.worn);
  const ids = (worn: boolean) => changed.filter((d) => d.worn === worn).map((d) => d.id);
  const save = async () => {
    setBusy(true);
    await onWear({ on: ids(false), off: ids(true) });
    setBusy(false);
  };
  return (
    <>
      <div class="several" role="group" aria-labelledby="several-title">
        <h3 id="several-title">{t('Puestos', 'Worn')}</h3>
        {mine.map((d) => (
          <CheckRow key={d.id} name={d.name} checked={marked[d.id] ?? d.worn} disabled={busy} onChange={(e) => mark({ ...marked, [d.id]: e.currentTarget.checked })} />
        ))}
      </div>
      <div class="actions">
        <button class="action" disabled={busy || !changed.length} onClick={() => void save()}>
          {t('Guardar', 'Save')}
        </button>
      </div>
    </>
  );
}
