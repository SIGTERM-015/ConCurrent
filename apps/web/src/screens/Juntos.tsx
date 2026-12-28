import type { Device, Mode } from '../api/client';
import type { ControlSession } from '../control/session';
import { modeLabel, percent } from '../ui/format';
import { t } from '../ui/language';
import { Sheet } from '../ui/sheet';

/** Why a device that goes along is not doing its part, or null. `now` is the device as it is now. */
export function troubleOf({ state, device, modes }: ControlSession, { online, cable }: Device = device, mode: Mode | null): string | null {
  if (state.link === 'ended') return t('ya no tienes acceso.', 'you no longer have access.');
  if (state.link === 'lost') return t('sin conexión.', 'no connection.');
  if (!device.worn) return t('nadie lo lleva puesto.', 'nobody is wearing it.');
  if (device.grant.paused) return t('en pausa.', 'paused.');
  if (mode && !modes.includes(mode)) return t(`no puedes usar ${modeLabel[mode]}.`, `you can't use ${modeLabel[mode]}.`);
  if (online === false && !state.simulated) return cable ? t('el móvil del cable no está conectado.', 'the phone on the cable is not connected.') : t('está apagado.', 'is off.');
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
  onClose: () => void;
};

/** Which devices follow the print together with the one on screen. */
export function Juntos({ device, devices, others, mode, onChoose, onClose }: Props) {
  const along = others.map((o) => o.device.id);
  return (
    <Sheet title={t('A la vez', 'At the same time')} onClose={onClose}>
      <p>{t(`Todos hacen lo mismo que ${device.name}, cada uno hasta su límite.`, `They all do what ${device.name} does, each up to its own limit.`)}</p>
      {devices
        .filter((d) => d.id !== device.id)
        .map((d) => {
          const session = others.find((o) => o.device.id === d.id);
          const trouble = session && troubleOf(session, d, mode);
          const detail = trouble ? trouble[0]!.toUpperCase() + trouble.slice(1) : d.owner ? t('Tuyo', 'Yours') : `${d.ownerName ? t(`De ${d.ownerName} · `, `From ${d.ownerName} · `) : ''}${t('Hasta', 'Up to')} ${percent(d.cap)}`;
          return (
            <label class="together" key={d.id}>
              <span>
                <b>{d.name}</b>
                <small class={trouble ? 'trouble' : undefined}>{detail}</small>
              </span>
              <input
                type="checkbox"
                checked={!!session}
                onChange={(e) => onChoose(e.currentTarget.checked ? [...along, d.id] : along.filter((id) => id !== d.id))}
              />
            </label>
          );
        })}
      <div class="actions">
        <button class="action" onClick={onClose}>
          {t('Listo', 'Done')}
        </button>
      </div>
    </Sheet>
  );
}
