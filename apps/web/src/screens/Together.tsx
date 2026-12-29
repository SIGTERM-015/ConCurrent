import type { Device, Mode } from '../api/client';
import type { ControlSession } from '../control/session';
import { onlyUsb } from '../control/way';
import { CheckRow } from '../ui/check';
import { modeLabel, percent, wayLabel } from '../ui/format';
import { t } from '../ui/language';
import { lostWay } from './ChooseWay';

/** Why a device that goes along is not doing its part, or null. `now` is the device as it is now. */
export function troubleOf({ state, device, modes }: ControlSession, now: Device = device, mode: Mode | null): string | null {
  if (state.link === 'ended') return t('ya no tienes acceso.', 'you no longer have access.');
  if (state.link === 'lost') return t('sin conexión.', 'no connection.');
  if (!device.worn) return t('nadie lo lleva puesto.', 'nobody is wearing it.');
  if (device.grant.paused) return t('en pausa.', 'paused.');
  if (mode && !modes.includes(mode)) return t(`no puedes usar ${modeLabel[mode]}.`, `you can't use ${modeLabel[mode]}.`);
  if (now.online === false && !state.simulated) return onlyUsb(now) ? t('el USB no está conectado.', 'USB is not connected.') : t('está apagado.', 'is off.');
  const lost = !state.simulated && lostWay(now);
  if (lost) return t(`el ${wayLabel[lost]} no está conectado.`, `${wayLabel[lost]} is not connected.`);
  if (state.busy && !device.owner) return t('ocupado.', 'busy.');
  return state.notice;
}

type Props = {
  device: Device;
  devices: Device[];
  others: readonly ControlSession[];
  mode: Mode | null;
  /** The ones that go along, without the one that leads. */
  onChoose: (ids: string[]) => void;
};

/** Which devices follow the print together with the one on screen. A step of the sheet of the name. */
export function Together({ device, devices, others, mode, onChoose }: Props) {
  const along = others.map((o) => o.device.id);
  return (
    <div role="group" aria-labelledby="sheet-title">
      {devices
        .filter((d) => d.id !== device.id)
        .map((d) => {
          const session = others.find((o) => o.device.id === d.id);
          const trouble = session && troubleOf(session, d, mode);
          const detail = trouble ? trouble[0]!.toUpperCase() + trouble.slice(1) : d.owner ? t('Tuyo', 'Yours') : `${d.ownerName ? t(`De ${d.ownerName} · `, `From ${d.ownerName} · `) : ''}${t('Hasta', 'Up to')} ${percent(d.cap)}`;
          return (
            <CheckRow key={d.id} name={d.name} note={detail} trouble={!!trouble} checked={!!session} onChange={(e) => onChoose(e.currentTarget.checked ? [...along, d.id] : along.filter((id) => id !== d.id))} />
          );
        })}
    </div>
  );
}
