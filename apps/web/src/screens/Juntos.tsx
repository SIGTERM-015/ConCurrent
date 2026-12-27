import type { Device, Mode } from '../api/client';
import type { ControlSession } from '../control/session';
import { modeLabel } from '../ui/format';
import { Sheet } from '../ui/sheet';

/** Why a device that goes along is not doing its part, or null. */
export function troubleOf({ state, device, modes }: ControlSession, online: boolean | null, mode: Mode | null): string | null {
  if (state.link === 'ended') return 'ya no tienes acceso.';
  if (state.link === 'lost') return 'sin enlace.';
  if (device.grant.paused) return 'en pausa.';
  if (mode && !modes.includes(mode)) return `no puedes usar ${modeLabel[mode]}.`;
  if (online === false && !state.simulated) return 'está apagado.';
  if (state.busy && !device.owner) return 'ocupado.';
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
    <Sheet title="A la vez" onClose={onClose}>
      <p>Todos siguen la misma huella que {device.name}, cada uno hasta su tope.</p>
      {devices
        .filter((d) => d.id !== device.id)
        .map((d) => {
          const session = others.find((o) => o.device.id === d.id);
          const trouble = session && troubleOf(session, d.online, mode);
          const detail = trouble ? trouble[0]!.toUpperCase() + trouble.slice(1) : d.owner ? 'Tuyo' : `${d.ownerName ? `De ${d.ownerName} · ` : ''}Hasta ${d.cap} %`;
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
          Listo
        </button>
      </div>
    </Sheet>
  );
}
