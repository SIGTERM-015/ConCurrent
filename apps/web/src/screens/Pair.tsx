// Pairing a shocker with a hub that has OpenShock: it learns the number of the first order that it hears while its light blinks
// fast. The number is of our own making, and its kind is found by trying, so nobody has to know either.
import { HIGHEST_RADIO, HUB_MODELS, ShockerModelSchema, type Radio, type ShockerModel } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiClient, Device } from '../api/client';
import { explain } from '../api/errors';
import { newRadio } from '../cable/match';
import { t } from '../ui/language';
import { Failure } from '../ui/notice';
import { NumberField } from '../ui/number';
import { type Back, Under } from '../ui/screen';
import { SelectRow } from '../ui/select';

const MODEL_NAMES: Record<ShockerModel, string> = { caixianlin: 'CaiXianlin', petrainer: 'Petrainer', petrainer998dr: 'Petrainer 998DR', wellturnt330: 'WellturnT330', d80: 'D80' };
/** A hub of this server does not take all of them over its Wi-Fi. */
const kindsOf = ({ ways }: Device): readonly ShockerModel[] => (ways.some(({ hub }) => hub) ? HUB_MODELS : ShockerModelSchema.options);
/** Long enough to be noticed on a table. */
const TRY = { mode: 'vibrate', intensity: 20, durationMs: 2000 } as const;
/** From the order that teaches the number to the one that is felt: the shocker answers the first with a long beep, and does not vibrate. */
const LEARNS_MS = 4000;

/** The first kind goes twice: what fails most is that the light was not blinking. */
export const kindOf = (first: ShockerModel, tries: number, kinds: readonly ShockerModel[] = ShockerModelSchema.options) => {
  const order = [first, first, ...(['caixianlin', 'petrainer998dr', 'petrainer', 'wellturnt330', 'd80'] as const).filter((one) => one !== first && kinds.includes(one))];
  return order[tries % order.length]!;
};

type Props = {
  api: ApiClient;
  device: Device;
  /** All those of this person, whose numbers are taken. */
  devices: readonly Device[];
  back: Back;
  onDone: () => void;
};
export function PairShocker({ api, device, devices, back, onDone }: Props) {
  /** What it is called unless another kind proves right. Null until it is read. */
  const [radio, setRadio] = useState<Radio | null>(null);
  const [tries, setTries] = useState(0);
  const [asking, setAsking] = useState(false);
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const during = async (what: () => Promise<void>) => {
    setBusy(true);
    setError('');
    await what().catch((e) => setError(explain(e)));
    setBusy(false);
  };
  useEffect(
    () =>
      void api.radio(device.id).then(
        (known) => setRadio(known ?? newRadio(devices.map((d) => d.shocker))),
        (e) => setError(explain(e)),
      ),
    [api, device.id],
  );
  const here = useRef(true);
  /** The server has a kind that nobody has confirmed. */
  const unsure = useRef(false);
  const undo = async () => {
    if (unsure.current)
      await api.setRadio(device.id, radio!).then(
        () => (unsure.current = false),
        () => {},
      );
  };
  useEffect(() => () => void undo(), [radio]);
  useEffect(() => () => void (here.current = false), []);
  const pair = () =>
    during(async () => {
      const model = kindOf(radio!.model, tries, kindsOf(device));
      unsure.current = model !== radio!.model;
      // Said every time: another phone may have changed it.
      await api.setRadio(device.id, { shocker: radio!.shocker, model });
      await api.sendCommand(device.id, TRY);
      await new Promise((done) => setTimeout(done, LEARNS_MS));
      if (!here.current) return;
      await api.sendCommand(device.id, TRY);
      setAsking(true);
    });
  const problem = <Failure text={error} />;
  if (typing && radio)
    return (
      <Typed
        back={back}
        title={device.name}
        radio={radio}
        kinds={kindsOf(device)}
        busy={busy}
        onSave={(typed) =>
          during(async () => {
            await api.setRadio(device.id, typed);
            onDone();
          })
        }
      >
        {problem}
      </Typed>
    );
  if (asking)
    return (
      <Under key="asking" class="setup" back={back} title={t('¿Ha vibrado?', 'Did it vibrate?')}>
        <div class="actions">
          <button class="action" disabled={busy} onClick={() => ((unsure.current = false), onDone())}>
            {t('Sí', 'Yes')}
          </button>
          <button class="plain" disabled={busy} onClick={() => void during(async () => (await undo(), setTries(tries + 1), setAsking(false)))}>
            {t('No', 'No')}
          </button>
        </div>
      </Under>
    );
  return (
    <Under key="steps" class="setup" back={back} title={t(`Emparejar ${device.name}`, `Pair ${device.name}`)}>
      <ol class="steps">
        <li>{t('Mantén pulsado el botón del shocker', 'Hold down the button of the shocker')}</li>
        <li>{t('Suéltalo cuando parpadee rápido', 'Let go when it blinks fast')}</li>
      </ol>
      {problem}
      <div class="actions">
        <button class="action" disabled={busy || !radio} onClick={() => void pair()}>
          {busy ? t('Emparejando…', 'Pairing…') : t('Emparejar', 'Pair')}
        </button>
        <button class="quiet" disabled={busy || !radio} onClick={() => (setError(''), setTyping(true))}>
          {t('Escribir el número', 'Type the number')}
        </button>
      </div>
    </Under>
  );
}

/** For a shocker that has a number already, from another hub or program. */
function Typed({ back, title, radio, kinds, busy, onSave, children }: { back: Props['back']; title: string; radio: Radio; kinds: readonly ShockerModel[]; busy: boolean; onSave: (radio: Radio) => void; children: ComponentChildren }) {
  const [shocker, setShocker] = useState('');
  const [model, setModel] = useState(radio.model);
  return (
    <Under key="typed" class="setup" back={back} title={title}>
      <form onSubmit={(e) => (e.preventDefault(), onSave({ shocker: Number(shocker), model }))}>
        <label class="formrow">
          <span>{t('Número', 'Number')}</span>
          <NumberField required min={0} max={HIGHEST_RADIO} value={shocker} onInput={setShocker} />
        </label>
        <SelectRow title={t('Modelo', 'Model')} options={kinds.map((value) => ({ value, label: MODEL_NAMES[value] }))} value={model} disabled={busy} onPick={setModel} />
        {children}
        <button class="action big" type="submit" disabled={busy || shocker === ''}>
          {t('Guardar', 'Save')}
        </button>
      </form>
    </Under>
  );
}
