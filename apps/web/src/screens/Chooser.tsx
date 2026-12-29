// What the name on Control opens: which device it is about, the ones that go along with it, and the way to it.
import type { Way } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device, Mode } from '../api/client';
import type { ControlSession } from '../control/session';
import type { Choice } from '../control/way';
import { listText, pageLabel, wayLabel } from '../ui/format';
import { t } from '../ui/language';
import { Row } from '../ui/row';
import { Sheet } from '../ui/sheet';
import { Together } from './Together';
import { ChooseWay, wayNow } from './ChooseWay';

const TITLE = { list: pageLabel.Devices, along: t('A la vez', 'At the same time'), way: t('Conexión', 'Connection') };
type Step = keyof typeof TITLE;

/** Whose a device is, when it is not of who looks. */
export const whose = ({ owner, ownerName }: Device) => (owner ? null : ownerName ? t(`De ${ownerName}`, `Shared by ${ownerName}`) : t('Compartido contigo', 'Shared with you'));

type Props = {
  device: Device;
  devices: Device[];
  others: readonly ControlSession[];
  mode: Mode | null;
  /** The way of the last pulse. */
  playing: Way | null;
  /** Whether there is a way to choose. */
  routed: boolean;
  /** The devices to use from now on, the one that leads first. */
  onChoose: (ids: string[]) => void;
  onWay: (choice: Choice) => void;
  onClose: () => void;
};

export function Chooser({ device, devices, others, mode, playing, routed, onChoose, onWay, onClose }: Props) {
  const several = devices.length > 1;
  const [asked, setStep] = useState<Step>('list');
  // With one device the way is all there is to choose. And what a step is about may go away under it.
  const step = !several ? 'way' : asked === 'way' && !routed ? 'list' : asked;
  /** The step that was just left, whose row gets the focus back. */
  const left = useRef<Step>('list');
  const focus = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step !== 'list' || left.current !== 'list') focus.current?.focus();
  }, [step]);
  const go = (next: Step) => ((left.current = step), setStep(next));
  const row = (to: Step, note: string) => <Row ref={left.current === to ? focus : undefined} title={TITLE[to]} note={note} opens onTap={() => go(to)} />;
  return (
    <Sheet title={TITLE[step]} onClose={onClose}>
      {step === 'list' ? (
        <>
          <div role="group" aria-labelledby="sheet-title">
            {devices.map((d) => (
              <button class="together" key={d.id} aria-pressed={d.id === device.id} onClick={() => (d.id !== device.id && onChoose([d.id]), onClose())}>
                <span>
                  <b>{d.name}</b>
                  {!d.owner && <small>{whose(d)}</small>}
                </span>
                <i />
              </button>
            ))}
          </div>
          <div class="rows">
            {row('along', others.length ? listText(others.map((o) => o.device.name)) : t('Ninguno', 'None'))}
            {routed && row('way', wayLabel[wayNow(device, playing)])}
          </div>
        </>
      ) : (
        <>
          {several && (
            <button class="back" ref={focus} onClick={() => go('list')}>
              <span aria-hidden="true">←</span> {TITLE.list}
            </button>
          )}
          {step === 'along' ? (
            <Together device={device} devices={devices} others={others} mode={mode} onChoose={(ids) => onChoose([device.id, ...ids])} />
          ) : (
            <ChooseWay device={device} playing={playing} onChoose={onWay} />
          )}
          <div class="actions">
            <button class="action" onClick={onClose}>
              {t('Listo', 'Done')}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
