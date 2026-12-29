// How the orders of this person get to a device that has two ways: USB or Wi-Fi.
import type { Way } from '@concurrent/core';
import type { Device } from '../api/client';
import { choiceOf, nextWay, type Choice } from '../control/way';
import { CheckRow } from '../ui/check';
import { wayLabel } from '../ui/format';
import { t } from '../ui/language';

/** The way in use or, at rest, the one that the next touch takes. `playing` is the one of the last pulse. */
export const wayNow = ({ id, ways }: Device, playing: Way | null) => playing ?? nextWay(ways, choiceOf(id));
/** The way that the next touch takes, when it is known not to be there and nothing takes its place. */
export function lostWay({ id, ways }: Device): Way | null {
  if (ways.length < 2) return null;
  const next = nextWay(ways, choiceOf(id));
  return ways.find(({ way }) => way === next)?.online === false ? next : null;
}

/** A step of the sheet of the name. */
export function ChooseWay({ device, playing, onChoose }: { device: Device; playing: Way | null; onChoose: (choice: Choice) => void }) {
  const choice = choiceOf(device.id);
  const change = (what: Partial<Choice>) => onChoose({ ...choice, ...what });
  const row = (way: Way | null, name: string, note: string | false) => (
    <CheckRow key={name} one="way" name={name} note={note} checked={choice.way === way} onChange={() => change({ way })} />
  );
  return (
    <>
      <div role="radiogroup" aria-labelledby="sheet-title">
        {row(null, t('Automática', 'Automatic'), false)}
        {device.ways.map(({ way, online }) => row(way, wayLabel[way], way === playing ? t('En uso', 'In use') : online === false && t('Sin conexión', 'Offline')))}
      </div>
      <CheckRow name={t('Cambiar si falla', 'Switch if it fails')} checked={choice.failover} onChange={(e) => change({ failover: e.currentTarget.checked })} />
    </>
  );
}
