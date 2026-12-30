// The devices of this person, and the bands of this browser.
import type { Device } from '../api/client';
import { band, canUseBand } from '../control/heart';
import { useChanges } from '../ui/changes';
import { wayLabel } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { Failure } from '../ui/notice';
import { Row } from '../ui/row';
import { type Back, DEVICES, Heading, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { EveryoneWarn } from '../ui/warn';

/** The ways of a device, and which of them is known not to be there. */
export const waysText = ({ ways }: Device) =>
  ways.map(({ way, online }) => (online === false ? t(`${wayLabel[way]} sin conexión`, `${wayLabel[way]} offline`) : wayLabel[way])).join(' · ') || t('Simulador', 'Simulator');

const there = ({ ways }: Device) => ways.filter(({ online }) => online !== false);
/** The ones that are there, in symbols. One that is not says so in words, as the note of its row. */
export const Ways = ({ device }: { device: Device }) => (
  <span class="ways">
    {there(device).length > 0 && <span class="visually-hidden">{waysText({ ...device, ways: there(device) })}</span>}
    {there(device).map(({ way }) => (
      <Icon key={way} name={way} />
    ))}
  </span>
);
export const waysNote = (device: Device) => (device.ways.length && there(device).length === device.ways.length ? '' : waysText({ ...device, ways: device.ways.filter(({ online }) => online === false) }));

const BAND = t('Pulsera', 'Band');
export function useBand() {
  useChanges(band);
  return band;
}

type Props = {
  /** The ones this person owns. */
  devices: readonly Device[];
  /** The vibration before the shocks of everyone else on all of them. */
  general: number | null;
  onWarn: (warn: number | null) => void;
};

export function Devices({ devices, general, onWarn }: Props) {
  const { known, state } = useBand();
  const bands = canUseBand() ? known : [];
  return (
    <section class="side" aria-labelledby="devices-title">
      <Heading id="devices-title" title={DEVICES.label} />
      <div class="rows">
        {devices.length + bands.length === 0 && <p class="sub pad">{t('No tienes ninguno propio.', 'You have none of your own.')}</p>}
        {devices.map((d) => (
          <Row key={d.id} to={hrefTo('devices', d.id)} title={d.name} note={waysNote(d)} end={<Ways device={d} />} />
        ))}
        {bands.map(({ key, name }) => (
          <Row key={key} to={hrefTo('devices', 'band', key)} title={BAND} note={[name, 'Bluetooth', ...(state.key === key && state.link === 'on' ? [t('Conectada', 'Connected')] : [])].join(' · ')} />
        ))}
      </div>
      <div class="actions">
        <a class="action" href={hrefTo('devices', 'add')}>
          {t('Añadir', 'Add')}
        </a>
      </div>
      {devices.length > 0 && (
        <div class="rows apart">
          <EveryoneWarn value={general} onChange={onWarn} />
        </div>
      )}
    </section>
  );
}

/** One band. It is only in this browser, and connecting it may take a tap on each visit. */
export function OneBand({ of, name, back, onGone }: { of: string; name: string; back: Back; onGone: () => void }) {
  const { state } = useBand();
  const { toast } = useShell();
  const mine = state.key === of;
  const link = mine ? state.link : 'off';
  return (
    <Under back={back} title={name}>
      <div class="rows">
        <Row
          title="Bluetooth"
          note={<span role="status">{link === 'on' ? t('Conectada', 'Connected') : link === 'connecting' ? t('Conectando…', 'Connecting…') : t('Sin conectar', 'Not connected')}</span>}
          control={
            link !== 'on' && (
              <button class="plain" disabled={state.link === 'connecting'} onClick={() => void band.connect(of)}>
                {t('Conectar', 'Connect')}
              </button>
            )
          }
        />
        <Row
          title={<span class="error">{t('Eliminar', 'Delete')}</span>}
          onTap={() => {
            void band.forget(of);
            toast(t('Hecho', 'Done'));
            onGone();
          }}
        />
      </div>
      {(mine || state.key === null) && <Failure text={state.problem} />}
    </Under>
  );
}
