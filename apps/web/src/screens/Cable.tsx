// Which device is each shocker of a hub on USB. The Android app opens it as a page of its own, and takes back a key for each.
// On a computer it is a step of the web app: src/screens/ConnectHub.tsx.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { HIGHEST_RADIO, type Radio } from '@concurrent/core';
import { z } from 'zod';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { DeviceError, SetUpRun, type Choice, type Work } from '../cable/connect';
import { between } from '../cable/keys';
import { freeName, has, newRadio, planFor, USUAL, wasOf, type Pair, type Plan, type Radios, type SetUp, type Was } from '../cable/match';
import { appIntent } from '../control/notice';
import { CheckRow } from '../ui/check';
import { Entry, Failed, WayBack } from '../ui/entry';
import { NAMED } from '../ui/field';
import { providerName } from '../ui/format';
import { Brand } from '../ui/icons';
import { language, t } from '../ui/language';
import { AGAIN, ANYWAY, Failure, Problem, UNCONFIRMED } from '../ui/notice';
import { Row } from '../ui/row';
import { useSaving } from '../ui/saving';
import { SelectRow } from '../ui/select';
import { theme, vision } from '../ui/theme';

/** `state` is a word that proves the answer is to the question of the app. */
export type CableRequest = { state: string; hub: SetUp; phone: string; nightly: boolean };

export function cableRequest(search: string): CableRequest | null {
  const query = new URLSearchParams(search);
  const state = query.get('cable') ?? '', shockers = query.get('shockers') ?? '';
  const name = z.enum(['Next', 'Lite', 'Hub']).catch('Hub').parse(query.get('hub'));
  if (!/^[\w-]{16,128}$/.test(state)) return null;
  const rest = { state, phone: query.get('phone')?.trim().slice(0, 128) || t('Móvil', 'Phone'), nightly: query.get('app') === 'nightly' };
  if (query.get('firmware') === 'openshock') return { ...rest, hub: { firmware: 'openshock', name } };
  if (!/^\d{1,10}(,\d{1,10})*$/.test(shockers)) return null;
  return { ...rest, hub: { firmware: 'pishock', name, shockers: [...new Set(shockers.split(',').map(Number))] } };
}

export type CableKey = Pair & { key: string };
/** The way back into the app, with the keys on board. Only our own app can take it. */
export const cableIntent = ({ state, nightly }: CableRequest, server: string, keys: CableKey[]) =>
  appIntent('cable', nightly, { state, server, language, theme: theme(), vision: vision(), keys: JSON.stringify(keys) });

/** The app takes no answer with more than these. */
const MOST = 16;

/** Why these cannot be the shockers of one hub, or null. */
export function clash(all: ReadonlyArray<Omit<Pair, 'device'>>): string | null {
  if (all.some(({ shocker, model }) => model && !(Number.isInteger(shocker) && shocker >= 0 && shocker <= HIGHEST_RADIO))) return t('Ese número no es válido.', 'That number is not valid.');
  if (all.length > MOST) return t(`${MOST} aparatos como mucho.`, `${MOST} devices at most.`);
  if (new Set(all.map(({ shocker, model }) => `${model} ${shocker}`)).size < all.length) return t('Dos aparatos tienen el mismo número.', 'Two devices have the same number.');
  return null;
}

/** The page that the app opens. */
export function Cable({ api, request }: { api: ApiClient; request: CableRequest }) {
  const [back, setBack] = useState('');
  const run = useRef(new SetUpRun(api, request.phone)).current;
  useEffect(() => void (document.title = 'USB · ConCurrent'), []);

  if (back)
    return (
      <WayBack title={t('USB listo', 'USB ready')} to={back}>
        {t('Volver a la app', 'Back to the app')}
      </WayBack>
    );
  return (
    <main id="main">
      <Pairing
        api={api}
        hub={request.hub}
        known={[]}
        home
        onConnect={async (work) => {
          await run.connect(work, {
            giveAll: (keys) => {
              const href = cableIntent(request, location.origin, keys);
              setBack(href);
              location.href = href;
            },
          });
        }}
        frame={(title, children) => (
          <section class="side consent">
            <Brand />
            <h1>{title}</h1>
            {children}
          </section>
        )}
      />
    </main>
  );
}

type Read = { devices: Device[]; radios: Radios };
/** What this person has now, and how each OpenShock is called by radio. */
export async function readMine(api: ApiClient): Promise<Read> {
  const devices = (await api.devices()).filter((d) => d.owner);
  const radios = devices
    .filter((d) => d.kind === 'openshock')
    .map(async ({ id }) => {
      // An account that cannot be read now says nothing.
      const radio = await api.radio(id).catch((e) => {
        if (e instanceof ApiError) return null;
        throw e;
      });
      return [id, radio] as const;
    });
  return { devices, radios: Object.fromEntries(await Promise.all(radios)) };
}

type PairingProps = {
  api: ApiClient;
  hub: SetUp;
  /** What was set up here before. */
  known: readonly Pair[];
  /** The one device that it is about. */
  only?: string | undefined;
  /** What is certain is connected without asking. Without this it waits for the tap that everything else needs. */
  alone?: boolean;
  /** Fails when it could not be done, and then it can be tried again. With `last` there is nothing more to ask. */
  onConnect: (work: Work, last: boolean) => Promise<void>;
  /** There is nothing left to do, and these are the devices that are here already. */
  onNothing?: (devices: string[]) => void;
  /** Another hub, when this one is not the one of the device. */
  onOther?: () => void;
  /** There is no app around this to go back to. */
  home?: boolean;
  frame: (title: string, children: ComponentChildren) => ComponentChildren;
};

export function Pairing({ api, hub, known, only, alone = false, onConnect, onNothing, onOther, home, frame }: PairingProps) {
  const [read, setRead] = useState<Read | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const { busy, error, setError, run } = useSaving();
  /** What waits for a yes, because a device did not confirm its stop. */
  const [unconfirmed, setUnconfirmed] = useState<{ choices: Choice[]; last: boolean } | null>(null);
  /** It is none of those that had the other firmware. */
  const [none, setNone] = useState(false);
  /** False when it could not. What was read before stays. */
  const load = async () => {
    try {
      const now = await readMine(api);
      // One that has a way again has its number from there, and what was written down before may be another one.
      for (const { id, ways } of now.devices) if (ways.length && between.read()[id]) between.write(id, null);
      setRead(now);
      setFailed(null);
      return true;
    } catch (e) {
      setFailed(e);
      return false;
    }
  };
  useEffect(() => void load(), []);

  const was = between.read();
  const plan = read && planFor(hub, read.devices, read.radios, known, only, was);
  /** A hub with OpenShock cannot say that there is more, so one answer is all. */
  const connect = async (choices: Choice[], last = hub.firmware === 'openshock', force = false) => {
    const wrong = clash(choices) ?? (read && taken(choices, read));
    setError(wrong ?? '');
    if (wrong) return;
    await run(async () => {
      setUnconfirmed(null);
      try {
        await onConnect({ kind: hub.firmware, devices: read!.devices, choices, force }, last);
      } catch (e) {
        const cause = e instanceof DeviceError ? e.cause : e;
        const isChanging = read!.devices.some((d) => d.kind !== hub.firmware && choices.some(({ device }) => device === d.id));
        // It may have lost its account or its kind before that. It is read before anything is said, and what cannot be read is not shown.
        if (isChanging && !(await load())) return setRead(null);
        if (cause instanceof ApiError && cause.code === 'stop_unconfirmed') return setUnconfirmed({ choices, last });
        throw e;
      }
      if (last) return true;
      // There may be more to ask about, and now it is known what is here.
      if (alone) await load();
    });
  };
  const sure = plan?.sure ?? [];
  const isDone = plan !== null && (only !== undefined ? plan.here.some(({ device }) => device === only) : hub.firmware === 'pishock' && hub.shockers.length > 0 && !sure.length && !plan.ask.length && !plan.flashed.length);
  /** Once for each: what failed waits for a tap. */
  const tried = useRef('');
  useEffect(() => {
    if (!plan || busy) return;
    const these = sure.map(({ device, shocker }) => `${device}/${shocker}`).join();
    if (alone && these && tried.current !== these) {
      tried.current = these;
      void connect(sure);
    } else if (isDone) onNothing?.(plan.here.map(({ device }) => device));
  });

  const title = `${providerName[hub.firmware]} ${hub.name}`;
  if (!read || !plan) return failed ? <Failed title={t('Tus aparatos no han cargado', 'Your devices did not load')} error={failed} retry={load} /> : <Entry title={t('Cargando', 'Loading')} text="" />;
  if (hub.firmware === 'pishock' && !hub.shockers.length) {
    const none = t('El hub no tiene shockers', 'The hub has no shockers');
    return home ? <Entry title={none} text="" home /> : frame(title, <p class="sub pad">{none}</p>);
  }

  const names = (id: string) => read.devices.find((d) => d.id === id)?.name ?? '';
  const problem = (
    <>
      {unconfirmed && <Problem text={UNCONFIRMED} label={ANYWAY} danger busy={busy} run={() => void connect(unconfirmed.choices, unconfirmed.last, true)} />}
      <Failure text={error} />
    </>
  );

  const free = plan.sure.length + plan.ask.length + plan.flashed.length;
  if (plan.lacks !== undefined || (only !== undefined && !isDone && !free))
    return frame(
      title,
      <Problem
        text={plan.lacks === undefined ? t('Sus shockers ya son otros aparatos.', 'Its shockers are already other devices.') : t(`Este hub no tiene el shocker ${plan.lacks}.`, `This hub does not have shocker ${plan.lacks}.`)}
        label={t('Elegir otro', 'Choose another one')}
        run={onOther}
      />,
    );
  // Nothing to ask about, or not yet.
  if (alone && (sure.length || isDone))
    return frame(
      title,
      <>
        <div class="rows">
          {[...plan.here, ...sure].map(({ device }) => (
            <Row key={device} title={names(device)} note={<span role="status">{busy && !plan.here.some((one) => one.device === device) ? t('Conectando…', 'Connecting…') : 'USB'}</span>} />
          ))}
        </div>
        {problem}
        {error && (
          <div class="actions">
            <button class="action" disabled={busy} onClick={() => void connect(sure)}>
              {AGAIN}
            </button>
          </div>
        )}
      </>,
    );

  /** What the tap does besides. */
  const along: Choice[] = alone ? [] : sure;
  /** The hub of a device with the other firmware is this one now, so its account leads nowhere. */
  const flashedNote = (id: string, shocker: number) => {
    const old = read.devices.find((d) => d.id === id)!;
    return [`Shocker ${shocker}`, ...(has(old, 'wifi') ? [t(`Quita ${providerName[old.kind]}`, `Removes ${providerName[old.kind]}`)] : [providerName[old.kind]])].join(' · ');
  };
  const tap = (key: string, name: string, note: string, choice: Choice) => (
    <Row key={key} title={name} note={note} opens disabled={busy} onTap={() => void connect([...along, choice])} />
  );
  const changed = plan.flashed.filter((one): one is { device: string; shocker: number } => one.shocker !== null);
  if (changed.length && !none)
    return frame(
      title,
      <>
        <div class="rows">
          {changed.map(({ device, shocker }) =>
            tap(device, names(device), flashedNote(device, shocker), { device, shocker, ...(hub.firmware === 'openshock' && { model: was[device]?.model ?? USUAL }) }),
          )}
          {only === undefined && <Row title={t('Otro aparato', 'Another device')} opens disabled={busy} onTap={() => setNone(true)} />}
        </div>
        {problem}
      </>,
    );
  if (only !== undefined && hub.firmware === 'pishock')
    return frame(
      title,
      <>
        <div class="rows">{plan.ask.map((one) => ('maybe' in one ? tap(String(one.shocker), `Shocker ${one.shocker}`, names(only), { device: only, shocker: one.shocker }) : null))}</div>
        {problem}
      </>,
    );

  const Form = hub.firmware === 'pishock' ? PiShockForm : OpenShockForm;
  return frame(
    title,
    <Form
      plan={plan}
      devices={read.devices}
      was={was}
      only={only}
      busy={busy}
      along={along}
      onConnect={(choices) => {
        // With OpenShock the form has them too, where they can be unmarked.
        const all = hub.firmware === 'openshock' ? choices : [...along, ...choices];
        if (all.length) void connect(all, true);
        else onNothing?.(plan.here.map(({ device }) => device));
      }}
    >
      {problem}
    </Form>,
  );
}

/** Whether one of these shockers is another device already. */
function taken(choices: readonly Choice[], { devices, radios }: Read): string | null {
  for (const { device, shocker, model } of choices) {
    const all = devices.filter((d) => {
      const radio = radios[d.id];
      if (d.kind !== (model ? 'openshock' : 'pishock')) return false;
      return radio ? radio.shocker === shocker && radio.model === model : d.shocker === shocker;
    });
    // Two devices may be the same shocker, and one of them was chosen.
    const same = all.some((d) => d.id === device) ? undefined : all[0];
    if (same) return t(`El shocker ${shocker} ya es ${same.name}.`, `Shocker ${shocker} is already ${same.name}.`);
  }
  return null;
}

type FormProps = {
  plan: Pick<Plan, 'ask' | 'flashed' | 'here'>;
  devices: readonly Device[];
  was: Was;
  only?: string | undefined;
  busy: boolean;
  /** Connected with the same tap. */
  along: readonly Choice[];
  onConnect: (choices: Choice[]) => void;
  /** What the button says when no device is new. */
  action?: string;
  children: ComponentChildren;
};
const COLLAR = t('Collar', 'Collar');
const NEW = t('Nuevo', 'New');
const Submit = ({ disabled, children }: { disabled: boolean; children: string }) => (
  <button class="action big" type="submit" disabled={disabled}>
    {children}
  </button>
);
const submitText = (choices: readonly Choice[], action = t('Activar USB', 'Turn USB on')) => (choices.some((one) => one.name !== undefined) ? t('Añadir', 'Add') : action);
const NameField = ({ value, onInput }: { value: string; onInput: (name: string) => void }) => (
  <label class="formrow">
    <span>{t('Nombre', 'Name')}</span>
    <input class="words" {...NAMED} autoComplete="off" value={value} onInput={(e) => onInput(e.currentTarget.value)} />
  </label>
);
/** The ones that need no answer. */
const Along = ({ all, devices }: { all: ReadonlyArray<Pick<Pair, 'shocker'> & { device?: string | undefined }>; devices: readonly Device[] }) => (
  <>
    {all.map(({ device, shocker }) => (
      <div class="formrow" key={device}>
        <span>Shocker {shocker}</span>
        <b>{devices.find((d) => d.id === device)?.name}</b>
      </div>
    ))}
  </>
);

/** The hub says its shockers. Each is a device that is there, a new one, or none. */
function PiShockForm({ plan, devices, was, busy, along, onConnect, children }: FormProps) {
  const asked = plan.ask.flatMap((one) => ('maybe' in one ? [one] : []));
  type Answer = { is: string; name: string };
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const settled = [...plan.here, ...along];
  const names = devices.map((d) => d.name);
  const lines = asked.map(({ shocker, maybe }) => {
    // With somebody to confuse it with, only the person knows. They may have said it already, before something failed.
    // Next to one that is there, a new one is only made when somebody asks for it.
    const before = devices.find((d) => maybe.includes(d.id) && wasOf(was, d)?.shocker === shocker);
    const { is = before ? before.id : maybe.length ? '' : settled.length ? 'none' : 'new', name } = answers[shocker] ?? {};
    const answer = { shocker, maybe, is, name: name ?? freeName(names, COLLAR) };
    if (is === 'new') names.push(answer.name);
    return answer;
  });
  const change = (shocker: number, what: Partial<Answer>) => {
    const { is, name } = lines.find((line) => line.shocker === shocker)!;
    // Each device is one shocker, so choosing it here takes it from the other.
    const others = Object.fromEntries(Object.entries(answers).map(([key, one]) => [key, one.is === what.is && devices.some((d) => d.id === one.is) ? { ...one, is: '' } : one]));
    setAnswers({ ...others, [shocker]: { is, name, ...what } });
  };
  const choices = lines.flatMap(({ shocker, is, name }): Choice[] => (is === 'new' ? [{ shocker, name: name.trim() }] : is === '' || is === 'none' ? [] : [{ shocker, device: is }]));
  return (
    <form onSubmit={(e) => (e.preventDefault(), onConnect(choices))}>
      <Along all={settled} devices={devices} />
      {lines.map(({ shocker, maybe, is, name }) => (
        <fieldset class="radio" key={shocker} disabled={busy}>
          <legend class="visually-hidden">Shocker {shocker}</legend>
          {maybe.length ? (
            <SelectRow
              title={`Shocker ${shocker}`}
              required
              placeholder={t('Elige', 'Choose')}
              options={[...devices.filter((d) => maybe.includes(d.id)).map((d) => ({ value: d.id, label: d.name })), { value: 'new', label: NEW }, { value: 'none', label: t('Ninguno', 'None') }]}
              value={is}
              disabled={busy}
              onPick={(is) => change(shocker, { is })}
            />
          ) : (
            lines.length + settled.length > 1 && (
              <CheckRow name={`Shocker ${shocker}`} checked={is === 'new'} onChange={(e) => change(shocker, { is: e.currentTarget.checked ? 'new' : 'none' })} />
            )
          )}
          {is === 'new' && <NameField value={name} onInput={(next) => change(shocker, { name: next })} />}
        </fieldset>
      ))}
      {children}
      <Submit disabled={busy || !(choices.length + settled.length)}>{settled.length > along.length && !(choices.length + along.length) ? t('Listo', 'Done') : submitText(choices)}</Submit>
    </form>
  );
}

type Line = { device: string | null; on: boolean; name: string; radio: Radio; /** Nobody has called its shocker so yet. */ fresh: boolean };

/** The ones in `along` are marked. The hub sends to whatever it is told. A shocker whose number nobody says gets one here, and learns it when it is paired. */
export function OpenShockForm({ plan, devices, was, only, busy, along, onConnect, action, children }: FormProps) {
  const [lines, setLines] = useState<Line[]>(() => {
    const taken = devices.map((d) => d.shocker);
    const invent = () => {
      const radio = newRadio(taken);
      taken.push(radio.shocker);
      return radio;
    };
    const asked = [...plan.ask.flatMap((one) => ('radio' in one ? [one] : [])), ...(only === undefined ? [] : plan.flashed.map(({ device }) => ({ device, radio: null })))];
    const settled = along.map(({ device = null, shocker, model = USUAL }): Line => ({ device, on: true, name: '', radio: { shocker, model }, fresh: false }));
    const mine = asked.map(({ device, radio }): Line => {
      const one = devices.find((d) => d.id === device);
      const before = wasOf(was, one)?.shocker ?? one?.shocker ?? HIGHEST_RADIO + 1;
      const known = radio ?? (before > HIGHEST_RADIO ? null : { shocker: before, model: wasOf(was, one)?.model ?? USUAL });
      // Between two, nothing is chosen for them.
      return { device, on: asked.length === 1, name: '', radio: known ?? invent(), fresh: !known };
    });
    const another: Line = { device: null, on: !settled.length && !mine.length, name: freeName(devices.map((d) => d.name), COLLAR), radio: invent(), fresh: true };
    return [...settled, ...mine, ...(only === undefined ? [another] : [])];
  });
  const change = (at: number, what: Partial<Line>) => setLines(lines.map((line, i) => (i === at ? { ...line, ...what } : line)));
  const choices = lines.flatMap(({ device, on, name, radio, fresh }): Choice[] => (on ? [{ ...radio, fresh, ...(device ? { device } : { name: name.trim() }) }] : []));
  return (
    <form onSubmit={(e) => (e.preventDefault(), onConnect(choices))}>
      {lines.map(({ device, on, name }, i) => {
        const title = device ? devices.find((d) => d.id === device)?.name : NEW;
        return (
          <fieldset class="radio" key={device ?? i} disabled={busy}>
            <legend class="visually-hidden">{title}</legend>
            {lines.length > 1 ? (
              <CheckRow name={title!} checked={on} onChange={(e) => change(i, { on: e.currentTarget.checked })} />
            ) : (
              device && (
                <div class="formrow">
                  <b>{title}</b>
                </div>
              )
            )}
            {on && !device && <NameField value={name} onInput={(next) => change(i, { name: next })} />}
          </fieldset>
        );
      })}
      {children}
      <Submit disabled={busy || !choices.length}>{submitText(choices, action)}</Submit>
    </form>
  );
}
