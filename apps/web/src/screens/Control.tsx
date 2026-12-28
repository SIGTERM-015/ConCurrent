import { WARNING } from '@concurrent/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device, Mode } from '../api/client';
import { clamp, levelForTravel, levelWord, ownerLevelForTravel } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState, type Grip } from '../control/session';
import { band, canUseBand, grows, heartPlayer, MAX_LIMIT, MIN_LIMIT, RULES, type BandState, type Rule } from '../control/heart';
import { draw, heightAt, levelForRing, maxTapMs, MIN_TAP_MS, player, RHYTHMS, ringLevels, tapMs, TOUCHES, type Rhythm, type Touch } from '../control/touch';
import { steps, timeStops } from '../control/stops';
import { useHold } from '../control/useHold';
import { GAMES, playable, type Game } from '../games/logic';
import { Dial, type Knob } from '../ui/dial';
import { clockTime, gameLabel, modeLabel, pad, percent, rhythmLabel, ruleLabel, secondsText, theirs, touchLabel, untilTime } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { Answer, OnPrint, useGame, type Table } from './Juegos';
import { Juntos, troubleOf } from './Juntos';
import { drawInk, PRINT_H, PRINT_W } from '../ui/ink';
import { onTheme } from '../ui/theme';
import { OwnWarn } from '../ui/warn';

type Props = {
  session: ControlSession;
  state: ControlState;
  online: boolean | null;
  devices: Device[];
  /** The ones that go along with this one. */
  others: readonly ControlSession[];
  /** The devices to use from now on, the one that leads first. */
  onChoose: (ids: string[]) => void;
  onCheck: () => void;
  /** The owner taps the light while they wear it. */
  onWorn: () => void;
  onPutOn: () => Promise<void>;
};

const capName = (device: Device) => (device.ownerName ? t(`Límite de ${device.ownerName}`, `${device.ownerName}'s limit`) : t('Tu límite', 'Your limit'));

/** What the light says. The first that is true wins, for everyone alike. Green is that an order would be felt. */
function lightOf(state: ControlState, { worn, paused, online, cable }: Device): [string, string] {
  if (state.link === 'ended') return ['bad', t('Sin acceso', 'No access')];
  if (state.link === 'lost') return ['bad', t('Sin conexión', 'Offline')];
  if (!worn) return ['', t('Quitado', 'Not worn')];
  if (state.link === 'connecting') return ['', t('Conectando', 'Connecting')];
  if (paused) return ['half', t('En pausa', 'Paused')];
  if (state.simulated) return ['', t('Simulador', 'Simulator')];
  if (online === false) return ['bad', cable ? t('Móvil sin conexión', 'Phone offline') : t('Aparato apagado', 'Device off')];
  return state.busy ? ['busy', t('Ocupado', 'Busy')] : ['good', t('Puesto', 'Worn')];
}

function statusLine(state: ControlState, device: Device) {
  if (state.link === 'lost' || state.link === 'ended')
    return state.ackAt === null ? t('Sin conexión todavía', 'Not connected yet') : t('Último nivel confirmado', 'Last confirmed level');
  if (state.link === 'connecting') return t('Conectando…', 'Connecting…');
  if (state.holding) return state.atCap ? t('Enviando · Límite', 'Sending · Limit') : state.level === 0 ? t('Pausa', 'Rest') : t('Enviando', 'Sending');
  if (state.busy) return `${t('En uso', 'In use')} · ${percent(state.acknowledged)}`;
  if (state.acknowledged > 0) return `${t('En marcha', 'Running')} · ${percent(state.acknowledged)}`;
  if (device.grant.paused) return t('En pausa', 'Paused');
  if (state.mode === null) return device.grant.shock ? t('Elige un modo', 'Pick a mode') : t('Solo mirar', 'View only');
  return t('Parado', 'Idle');
}

const START = t('Toca para empezar', 'Tap to start');
const ONCE = t('Toca una vez', 'Tap once');
const AGAIN = t('Toca otra vez para parar.', 'Tap again to stop.');
/** Held by a finger, so lifting it is what stops. The rest go on by themselves until another tap. */
const byFinger = (touch: Touch) => touch === 'arrastre' || touch === 'anillos';

function captionOf(state: ControlState, device: Device, online: boolean | null, how: How, heart: BandState, table: Table): [string, string] {
  const host = device.ownerName ?? t('Quien te invitó', 'Whoever invited you');
  if (state.link === 'ended') return [t('Ya no tienes acceso', 'You no longer have access'), t('Pregunta a quien te invitó.', 'Ask whoever invited you.')];
  if (state.link === 'lost') return [t('Sin conexión', 'Offline'), t('Reconectando. Al volver no se envía nada solo.', 'Reconnecting. Nothing is sent by itself afterwards.')];
  if (!device.worn)
    return device.owner
      ? [t('No lo llevas puesto', 'You are not wearing it'), t('Nadie puede enviar nada.', 'Nobody can send anything.')]
      : [t(`${host} no lo lleva puesto`, `${host} is not wearing it`), t('Podrás usarlo cuando se lo ponga.', 'You can use it once they put it on.')];
  if (state.holding && state.warning) return [t('Luego, la descarga', 'Then the shock'), nextText(state, how, table)];
  if (state.holding && how.touch === 'juegos') return table.caption;
  if (state.holding)
    return [
      state.atCap ? capName(device) : modeLabel[state.mode!],
      how.touch === 'corazon'
        ? `${pulseText(heart)} ${AGAIN}`
        : how.touch === 'ritmo'
          ? AGAIN
          : how.touch === 'toque' || how.touch === 'azar'
            ? ''
            : how.touch === 'anillos'
              ? t('Hacia fuera sube. Suelta para parar.', 'Outwards is stronger. Let go to stop.')
              : t('Arriba sube, abajo baja. Suelta para parar.', 'Up is stronger, down is weaker. Let go to stop.'),
    ];
  if (device.grant.paused)
    return [
      t('En pausa', 'Paused'),
      device.pausedUntil ? t(`${host} lo ha pausado hasta ${untilTime(device.pausedUntil)}.`, `${host} paused it until ${untilTime(device.pausedUntil)}.`) : t(`${host} lo ha pausado.`, `${host} paused it.`),
    ];
  if (state.busy) return [
      t('Ocupado', 'Busy'),
      device.owner
        ? t('Lo está usando otra persona. Si tocas, tomas el control.', 'Someone else is using it. Touch to take over.')
        : t('Lo está usando otra persona.', 'Someone else is using it.'),
    ];
  // Whatever the last hold ended with, this is why, and it is said once.
  if (online === false && device.cable) return [t('El móvil del cable no está conectado', 'The phone on the cable is not connected'), ''];
  if (state.notice) return [t('No se envía nada', 'Nothing is being sent'), state.notice];
  if (state.mode === null)
    return device.grant.shock
      ? [t('Elige un modo', 'Pick a mode'), t('Aquí solo puedes usar Electro.', 'You can only use Shock here.')]
      : [t('Solo puedes mirar', 'You can only watch'), t(`${host} decide qué puedes usar.`, `${host} decides what you can use.`)];
  if (online === false && !state.simulated) return [t('El aparato está apagado', 'The device is off'), window.concurrentHub ? '' : t('O no tiene red.', 'Or it has no network.')];
  if (how.touch === 'juegos') return table.caption;
  if (how.touch === 'toque') return [ONCE, t(`Envía ${percent(state.level)} durante ${secondsText(how.ms)}.`, `Sends ${percent(state.level)} for ${secondsText(how.ms)}.`)];
  if (how.touch === 'azar') return [
      ONCE,
      t(`Envía un nivel al azar entre ${how.low} y ${percent(how.high)}, hasta ${secondsText(how.ms)}.`, `Sends a random level between ${how.low} and ${percent(how.high)}, for up to ${secondsText(how.ms)}.`),
    ];
  if (how.touch === 'ritmo') return [START, `${t(`Va solo entre ${how.low} y ${percent(how.high)}.`, `Runs by itself between ${how.low} and ${percent(how.high)}.`)} ${AGAIN}`];
  if (how.touch === 'corazon') {
    if (heart.link === 'connecting') return [t('Buscando la pulsera', 'Looking for the band'), ''];
    if (heart.link === 'off') return [
        t('Conecta una pulsera', 'Connect a band'),
        heart.problem ?? t('Tu pulso controla el nivel. Vale cualquiera que lo comparta por Bluetooth.', 'Your pulse sets the level. Any band that shares it over Bluetooth works.'),
      ];
    return [START, `${pulseText(heart)} ${ruleText(how)}`];
  }
  if (how.touch === 'anillos') return [t('Mantén pulsado un anillo', 'Hold a ring'), t('Cuanto más fuera, más fuerte.', 'Further out is stronger.')];
  return [t('Mantén pulsado y desliza', 'Hold and slide'), t('Arriba sube, abajo baja.', 'Up is stronger, down is weaker.')];
}

/** How strong the shock after the vibration will be. */
function nextText({ level }: ControlState, { touch, rule, low, high }: How, { secret }: Table) {
  if (secret) return t('Nivel secreto.', 'Secret level.');
  if (touch === 'ritmo' || (touch === 'corazon' && grows(rule))) return t(`Entre ${low} y ${percent(high)}.`, `Between ${low} and ${percent(high)}.`);
  const next = percent(touch === 'corazon' ? high : level);
  return t(`Al ${next}.`, `At ${next}.`);
}
const pulseText = ({ link, bpm }: BandState) => {
  if (link !== 'on') return t('Pulsera desconectada.', 'Band disconnected.');
  return bpm === null ? t('Sin pulso todavía.', 'No pulse yet.') : t(`${bpm} pulsaciones.`, `${bpm} bpm.`);
};
function ruleText({ rule, limit }: How) {
  if (rule === 'late') return t('Un toque por latido.', 'One hit per beat.');
  if (rule === 'sube') return t('Más pulso, más fuerte.', 'Faster pulse, stronger.');
  return rule === 'pasa' ? t(`Se activa por encima de ${limit}.`, `Fires above ${limit}.`) : t(`Se activa por debajo de ${limit}.`, `Fires below ${limit}.`);
}

/** How the print answers a touch, and what each way needs to know. `warn` is the vibration this person wants before their shocks. */
type How = { touch: Touch; rhythm: Rhythm; low: number; high: number; ms: number; speed: number; rule: Rule; limit: number; game: Game; warn: number | null };
const HOW_KEY = 'concurrent-toque';
const touches = (device: Device) => TOUCHES.filter((touch) => (touch === 'corazon' ? canUseBand() : touch !== 'juegos' || playable(device)));

function savedHow(device: Device): How {
  const first: How = { touch: 'arrastre', rhythm: 'ola', low: 10, high: 40, ms: 1000, speed: 100, rule: 'late', limit: 120, game: 'ruleta', warn: null };
  try {
    const saved = JSON.parse(localStorage.getItem(HOW_KEY) ?? '{}') as Partial<How>;
    for (const k of ['low', 'high', 'ms', 'speed', 'limit', 'warn'] as const) if (typeof saved[k] === 'number') first[k] = saved[k];
    if (touches(device).includes(saved.touch!)) first.touch = saved.touch!;
    if (RHYTHMS.includes(saved.rhythm!)) first.rhythm = saved.rhythm!;
    if (RULES.includes(saved.rule!)) first.rule = saved.rule!;
    if (GAMES.includes(saved.game!)) first.game = saved.game!;
  } catch {
    /* Private mode, or something else wrote there. */
  }
  const high = Math.min(first.high, device.cap);
  return { ...first, ms: Math.min(first.ms, maxTapMs(device)), high, low: Math.min(first.low, high) };
}

export function Control({ session, state, online, devices, others, onChoose, onCheck, onWorn, onPutOn }: Props) {
  const { device } = session;
  /** As it is now. A session keeps the one it began with, and a pause does not start another. */
  const now = devices.find((d) => d.id === device.id) ?? device;
  const [how, setHow] = useState(() => savedHow(device));
  const [choosing, setChoosing] = useState(false);
  const [heart, setHeart] = useState(band.state);
  useEffect(() => band.subscribe(() => setHeart(band.state)), []);
  const tune = (change: Partial<How>) => {
    const next = { ...how, ...change };
    setHow(next);
    try {
      localStorage.setItem(HOW_KEY, JSON.stringify(next));
    } catch {
      /* It lasts as long as the page. */
    }
  };
  // A screen that turns off lifts the finger, and would cut a rhythm short.
  useEffect(() => {
    if (!state.holding) return;
    const lock = navigator.wakeLock?.request('screen').catch(() => null);
    return () => void lock?.then((l) => l?.release());
  }, [state.holding]);
  const frozen = state.link === 'lost' || state.link === 'ended';
  /** Nobody wears it, so there is nothing to choose or to touch. */
  const away = !device.worn && !frozen;
  const off = online === false && !state.simulated && !frozen && !away;
  /** The hub is not on the cable, so there is nothing to touch until the app says that it is back. */
  const gone = off && !!window.concurrentHub;
  const table = useGame(session, state, how);
  const game = how.touch === 'juegos' && !frozen && !away ? table : null;
  const secret = game?.secret ?? false;
  const word = levelWord(state.level, device.cap);
  const status = secret ? t('Nivel secreto', 'Secret level') : statusLine(state, device);
  /** At rest these ways have no single level to show. */
  const ranged = !state.holding && !frozen && (how.touch === 'azar' || how.touch === 'ritmo' || how.touch === 'corazon');
  const single = how.touch === 'corazon' && !grows(how.rule);
  const [caption, hint] = captionOf(state, now, online, how, heart, table);
  const [light, says] = lightOf(state, now);
  /** It vibrates, and there is still time to have no shock. */
  const warning = state.holding && state.warning;
  const wayOut = byFinger(how.touch) ? t('Suelta y no hay descarga', 'Let go and there is no shock') : t('Toca otra vez y no hay descarga', 'Tap again and there is no shock');
  const canChange = device.owner && !frozen && !away;
  const Light = canChange ? 'button' : 'p';
  const names = others.map((o) => o.device.name);
  const troubles = others.flatMap((o) => {
    const trouble = troubleOf(o, devices.find((d) => d.id === o.device.id), state.mode);
    return trouble ? [`${o.device.name}: ${trouble}`] : [];
  });

  return (
    <section
      class={
        'control' +
        (frozen ? ' offline' : '') +
        (state.link === 'up' && !off ? '' : ' unlinked') +
        (state.atCap && !secret ? ' wall' : '') +
        (away ? ' away' : '') +
        (state.holding ? ' holding' : '') +
        (warning ? ' warning' : '') +
        (state.mode === 'shock' ? ' electro' : '')
      }
      aria-labelledby="who"
    >
      <div class="identity">
        <div class="meta">
          <h1 class="name" id="who">
            {device.name}
          </h1>
          <Light class="link" onClick={canChange ? onWorn : undefined}>
            <i class={'dot ' + light} />
            {says}
            {canChange && <Icon name="chevron" class="small" />}
            {state.link === 'up' && state.ackAt !== null && !secret && (
              <small>
                {percent(state.acknowledged)} {t('a las', 'at')} {clockTime(state.ackAt)}
              </small>
            )}
          </Light>
        </div>
        {devices.length > 1 ? (
          <div class="devices">
            <label class="device">
              <Icon name="Aparatos" class="small" />
              <span class="visually-hidden">{t('Aparato', 'Device')}</span>
              <select value={device.id} onChange={(e) => onChoose([e.currentTarget.value])} disabled={state.holding}>
                {devices.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.owner ? t(`${d.name} (tuyo)`, `${d.name} (yours)`) : d.ownerName ? theirs(d.name, d.ownerName) : d.name}
                  </option>
                ))}
              </select>
              <Icon name="chevron" class="small" />
            </label>
            <button class={'device along' + (troubles.length ? ' trouble' : '')} disabled={state.holding} onClick={() => setChoosing(true)}>
              {names.length === 0 ? t('+ Otro a la vez', '+ Another at once') : names.length === 1 ? t(`y ${names[0]}`, `and ${names[0]}`) : t(`y ${names.length} más`, `and ${names.length} more`)}
            </button>
          </div>
        ) : (
          !device.owner && (
            <p class="device">
              {device.ownerName ? t(`De ${device.ownerName}`, `Shared by ${device.ownerName}`) : t('Compartido contigo', 'Shared with you')}
            </p>
          )
        )}
        {!away && session.modes.length > 0 && (
          <div class="modes" role="group" aria-label={t('Modo', 'Mode')}>
            {session.modes.map((m) => (
              <button
                key={m}
                aria-pressed={state.mode === m}
                class={'mode-pill' + (m === 'shock' ? ' mode-electro' : '') + (state.mode === m ? ' active' : '')}
                disabled={state.holding}
                onClick={() => session.selectMode(m)}
              >
                {modeLabel[m]}
              </button>
            ))}
          </div>
        )}
        {!away && state.mode === 'shock' && (
          <OwnWarn class="own" value={how.warn} asked={device.grant.warn} owner={device.ownerName} disabled={state.holding} onChange={(warn) => tune({ warn })} />
        )}
        {!away && <div class="reading">
          <div class="number" aria-hidden="true">
            {game ? game.reading : !ranged ? pad(state.level) : single ? how.high : `${how.low}–${how.high}`}
            <small>%</small>
          </div>
          <div>
            <div class="word" aria-hidden="true">
              {warning ? t('Vibrando', 'Vibrating') : game ? gameLabel[game.game] : !ranged ? word : how.touch === 'azar' ? touchLabel.azar : how.touch === 'ritmo' ? rhythmLabel[how.rhythm] : ruleLabel[how.rule]}
            </div>
            <div class="read-state">{warning ? wayOut : status}</div>
          </div>
          <p class="visually-hidden" role="status">
            {warning ? `${t('Vibrando', 'Vibrating')}. ${wayOut}.` : game ? `${caption}. ${hint}` : `${percent(state.level)}, ${word}. ${state.mode ? modeLabel[state.mode] : t('Sin modo', 'No mode')}. ${status}.`}
          </p>
        </div>}
        {frozen && state.ackAt !== null && (
          <p class="last" role="alert">
            {t('Última confirmación a las', 'Last confirmed at')} {clockTime(state.ackAt)} · {percent(state.acknowledged)}
          </p>
        )}
        {!device.owner && !away && (
          <div class="ledger">
            <span>{capName(device)}</span>
            <b>
              {percent(device.cap)} · {levelWord(device.cap, device.cap)}
            </b>
          </div>
        )}
      </div>
      <div class="plate">
        <Print session={session} state={state} how={how} tune={tune} table={game} away={away} gone={gone} />
        <div class={'caption' + (away || now.grant.paused ? ' told' : '')} role={away ? 'status' : state.notice ? 'alert' : undefined}>
          <strong>{caption}</strong>
          <span>{(!state.notice && !away && troubles[0]) || hint}</span>
        </div>
        {away ? (
          device.owner && <PutOn onPutOn={onPutOn} />
        ) : gone ? null : off ? (
          <button class="plain spaced" onClick={onCheck}>
            {t('Comprobar otra vez', 'Check again')}
          </button>
        ) : (
          session.modes.length > 0 && (
            <>
              <div class="touches" role="group" aria-label={t('Forma de tocar', 'Way of touching')}>
                {touches(device).map((touch) => (
                  <button key={touch} aria-pressed={touch === how.touch} disabled={state.holding && touch !== how.touch} onClick={() => tune({ touch })}>
                    <Icon name={touch} />
                    <span>{touchLabel[touch]}</span>
                  </button>
                ))}
              </div>
              <div class="extra">
                {game?.asking && <Answer table={game} />}
                {game && !game.asking && (
                  <div class="rhythms games" role="group" aria-label={t('Juego', 'Game')}>
                    {GAMES.map((name) => (
                      <button key={name} aria-pressed={name === how.game} disabled={state.holding && name !== how.game} onClick={() => tune({ game: name })}>
                        <Icon name={name} />
                        {gameLabel[name]}
                      </button>
                    ))}
                  </div>
                )}
                {how.touch === 'corazon' &&
                  (heart.link === 'on' || state.holding ? (
                    <div class="rhythms rules" role="group" aria-label={t('Qué hace el pulso', 'What the pulse does')}>
                      {RULES.map((rule) => (
                        <button key={rule} aria-pressed={rule === how.rule} onClick={() => tune({ rule })}>
                          {ruleLabel[rule]}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button class="plain" disabled={heart.link === 'connecting'} onClick={() => void band.choose()}>
                      {t('Conectar pulsera', 'Connect band')}
                    </button>
                  ))}
                {how.touch === 'ritmo' && (
                  <div class="rhythms" role="group" aria-label={touchLabel.ritmo}>
                    {RHYTHMS.map((rhythm) => (
                      <button key={rhythm} aria-pressed={rhythm === how.rhythm} onClick={() => tune({ rhythm })}>
                        <Trace rhythm={rhythm} />
                        {rhythmLabel[rhythm]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )
        )}
      </div>
      {choosing && (
        <Juntos
          device={device}
          devices={devices}
          others={others}
          mode={state.mode}
          onChoose={(ids) => onChoose([device.id, ...ids])}
          onClose={() => setChoosing(false)}
        />
      )}
    </section>
  );
}

function PutOn({ onPutOn }: { onPutOn: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button class="action put-on" disabled={busy} onClick={() => (setBusy(true), void onPutOn().finally(() => setBusy(false)))}>
      {t('Me lo pongo', "I'm wearing it")}
    </button>
  );
}

/** What a touch does. The settings of a rhythm can change while it plays. */
function begin(session: ControlSession, how: { current: How }, grip: Grip, ring?: number, table?: Table | null): boolean {
  const { touch, low, high } = how.current;
  const ms = tapMs(session.device, how.current.ms);
  const { cap } = session.device;
  session.warn = how.current.warn;
  // A second tap ends what the first one started.
  if (session.heldBy(PLAYING)) return session.release(PLAYING), false;
  switch (touch) {
    case 'arrastre':
      return session.press(grip);
    case 'anillos':
      return session.press(grip, ring === undefined ? undefined : levelForRing(ring, cap));
    case 'toque':
      return session.play(PLAYING, () => session.state.level, ms);
    case 'azar': {
      const one = draw([low, high], ms);
      return session.play(PLAYING, () => one.level, one.ms);
    }
    case 'ritmo':
      return session.play(
        PLAYING,
        player(() => ({ rhythm: how.current.rhythm, speed: how.current.speed, range: [how.current.low, how.current.high] })),
      );
    case 'juegos':
      table?.touch();
      return false;
    case 'corazon':
      if (band.state.link !== 'on') return false;
      return session.play(
        PLAYING,
        heartPlayer(() => ({ rule: how.current.rule, limit: how.current.limit, range: [how.current.low, how.current.high], bpm: band.state.bpm })),
      );
  }
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const RIPPLE_MS = 700;

/** The print itself, the thing to touch and the gauge of what is being sent. Space and Enter hold it, the arrows move it. */
function Print({ session, state, how, tune, table, away, gone }: { session: ControlSession; state: ControlState; how: How; tune: (change: Partial<How>) => void; table: Table | null; away: boolean; gone: boolean }) {
  const { device } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const finger = useRef({ id: -1, startY: 0, start: 0, x: 0.5, y: 0.57 });
  const settings = useRef(how);
  settings.current = how;
  const ring = useRef<number | undefined>(undefined);
  const hold = useHold(session, (grip) => !gone && begin(session, settings, grip, ring.current, table));
  /** A secret level would show in the ink. */
  const inkLevel = useRef<number | null>(null);
  inkLevel.current = table?.secret ? (table.marked ?? 50) : null;

  // One painter that runs while something moves, and rests when nothing does.
  const wake = useRef(() => {});
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const still = reducedMotion();
    let frame = 0, then = 0, level = 0, press = 0, shownStep = 0, before = 0, warnedAt = 0;
    let ripples: number[] = [];
    const paint = (now: number) => {
      const { holding, mode } = session.state;
      const warning = holding && session.state.warning;
      warnedAt = warning ? warnedAt || now : 0;
      /** The level that is felt, or the one that comes after the vibration. */
      const next = inkLevel.current ?? session.state.level;
      const asked = !warning ? next : now - warnedAt < WARNING.durationMs ? WARNING.intensity : 0;
      const dt = Math.min(50, now - (then || now));
      then = now;
      const target = asked / 100;
      // Up with the finger, down like ink drying.
      const ease = (from: number, to: number) => (still ? to : from + (to - from) * (1 - Math.exp(-dt / (to > from ? 45 : 130))));
      level = ease(level, target);
      press = ease(press, holding ? 1 : 0);
      before = ease(before, warning ? 1 : 0);
      const step = warning ? 0 : Math.floor(asked / 10);
      if (holding && !still && step > shownStep) ripples.push(now);
      shownStep = holding ? step : 0;
      ripples = ripples.filter((at) => now - at < RIPPLE_MS);
      const { x, y } = finger.current;
      const near = warning && !still ? clamp((now - warnedAt - WARNING.durationMs) / (WARNING.leadMs - WARNING.durationMs)) : 0;
      drawInk(ctx, { x, y, level, press, ripples: ripples.map((at) => (now - at) / RIPPLE_MS), mode, before: { shown: before, level: next / 100, near }, time: still ? null : now });
      const moving = Math.abs(level - target) > 0.002 || press > 0.01 || ripples.length > 0;
      frame = moving && !(still && !holding) ? requestAnimationFrame(paint) : 0;
      if (!frame) then = 0;
    };
    wake.current = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const off = session.subscribe(() => wake.current());
    const same = onTheme(() => wake.current());
    return () => {
      off();
      same();
      cancelAnimationFrame(frame);
    };
  }, [session]);
  useEffect(() => wake.current(), [inkLevel.current]);

  const place = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    finger.current.x = clamp(x);
    finger.current.y = clamp(y);
    ring.current = Math.hypot(x - 0.5, y - 0.5) * 2;
    return r;
  };

  const frozen = state.link === 'lost' || state.link === 'ended';
  const stamp = frozen ? t('Sin conexión', 'Offline') : away ? t('Quitado', 'Not worn') : state.simulated ? t('Simulador', 'Simulator') : null;
  return (
    <div class="field">
      <button
        class="touch"
        aria-label={t(
          `Huella. ${touchLabel[how.touch]}${state.simulated ? ', con el simulador' : ''}. Con teclado, usa espacio y las flechas arriba y abajo.`,
          `Print. ${touchLabel[how.touch]}${state.simulated ? ', on the simulator' : ''}. With a keyboard, use space and the up and down arrows.`,
        )}
        aria-pressed={state.holding}
        aria-disabled={!state.holding && (gone || !session.ready())}
        onPointerDown={(e) => {
          place(e);
          e.preventDefault();
          if (table?.asking) {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            return table.mark(1 - finger.current.y);
          }
          if (!hold.pointerDown(e)) return;
          Object.assign(finger.current, { id: e.pointerId, startY: e.clientY, start: session.state.level });
        }}
        onPointerMove={(e) => {
          const f = finger.current;
          if (table?.asking && e.currentTarget.hasPointerCapture(e.pointerId)) {
            place(e);
            return table.mark(1 - f.y);
          }
          if (f.id !== e.pointerId || !session.heldBy(f.id)) return;
          const r = place(e);
          if (how.touch === 'anillos') session.move(levelForRing(ring.current!, device.cap));
          if (how.touch !== 'arrastre') return;
          const travel = (f.startY - e.clientY) / r.height;
          session.move(device.owner ? ownerLevelForTravel(travel, f.start) : levelForTravel(travel, f.start, device.cap));
        }}
        onKeyDown={(e) => {
          ring.current = undefined;
          if (table?.asking) {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') table.step(e.key === 'ArrowUp' ? 1 : -1);
            else if (e.key === ' ' || e.key === 'Enter') table.tell();
            else return;
            return e.preventDefault();
          }
          hold.keyDown(e);
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          session.step(e.key === 'ArrowUp' ? 1 : -1);
        }}
        {...hold.ends}
      >
        <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />
        {table && <OnPrint table={table} />}
        {how.touch === 'anillos' && !away && (
          <span class="rings" aria-hidden="true">
            {ringLevels(device.cap).map((level, i, all) => (
              <i key={i} class={state.holding && state.level === level ? 'on' : ''} style={{ inset: `${50 - (50 * (i + 1)) / all.length}%` }}>
                <b data-level={level} />
              </i>
            ))}
          </span>
        )}
      </button>
      {!table?.secret && !away && session.modes.length > 0 && <Dials session={session} state={state} how={how} tune={tune} />}
      {!device.owner && !away && session.modes.length > 0 && (how.touch === 'arrastre' || how.touch === 'anillos') && (
        <div class="mark" aria-hidden="true">
          <span>{capName(device)}</span>
          <b>{percent(device.cap)}</b>
        </div>
      )}
      {stamp && (
        <span class={frozen ? 'frozen' : 'frozen pretend'} aria-hidden="true">
          {stamp}
        </span>
      )}
    </div>
  );
}

const LEVEL = t('Nivel', 'Level');

/** The numbers of a way to touch: how strong at the left of the print, and how long or how fast at the right. They can move while it plays. */
function Dials({ session, state, how, tune }: { session: ControlSession; state: ControlState; how: How; tune: (change: Partial<How>) => void }) {
  const { device } = session;
  const { touch, low, high, ms, speed, rule, limit } = how;
  // A ring is already a level.
  if (touch === 'anillos') return null;
  const levels = steps(1, device.cap);
  const highest: Knob = { label: t('Nivel más alto', 'Highest level'), stops: levels, value: high, text: percent(high), onInput: (v) => tune({ high: v, low: Math.min(v, low) }) };
  const lowest: Knob = { label: t('Nivel más bajo', 'Lowest level'), stops: levels, value: low, text: percent(low), onInput: (v) => tune({ low: v, high: Math.max(v, high) }) };
  /** One level instead of two. */
  const single = (touch === 'corazon' && !grows(rule)) || (touch === 'juegos' && how.game === 'ruleta');
  const time: Knob = { label: t('Duración', 'Duration'), stops: timeStops(MIN_TAP_MS, maxTapMs(device)), value: ms, text: secondsText(ms), onInput: (v) => tune({ ms: v }) };
  return (
    <>
      {touch === 'arrastre' || touch === 'toque' ? (
        <Dial
          side="left"
          name={touch === 'toque' ? LEVEL : state.holding ? t('Ahora', 'Now') : t('Empieza en', 'Starts at')}
          disabled={state.link !== 'up' || state.mode === null || device.grant.paused}
          knobs={[{ label: LEVEL, stops: steps(0, device.cap), value: state.level, text: percent(state.level), onInput: (v) => session.aim(v) }]}
        />
      ) : (
        <Dial side="left" name={LEVEL} knobs={single ? [{ ...highest, label: LEVEL }] : [highest, lowest]} />
      )}
      {(touch === 'toque' || touch === 'juegos') && <Dial side="right" name={t('Dura', 'Lasts')} knobs={[time]} />}
      {touch === 'azar' && <Dial side="right" name={t('Hasta', 'Up to')} knobs={[time]} />}
      {touch === 'ritmo' && (
        <Dial side="right" name={t('Velocidad', 'Speed')} knobs={[{ label: t('Velocidad', 'Speed'), stops: SPEEDS, value: speed, text: percent(speed), onInput: (v) => tune({ speed: v }) }]} />
      )}
      {touch === 'corazon' && (
        <Dial
          side="right"
          name={single ? t('Pulso', 'Pulse') : t('Máximo', 'Max')}
          knobs={[{ label: t('Pulsaciones', 'Heart rate'), stops: LIMITS, value: limit, text: String(limit), says: t(`${limit} pulsaciones por minuto`, `${limit} beats per minute`), onInput: (v) => tune({ limit: v }) }]}
        />
      )}
    </>
  );
}
const SPEEDS = steps(25, 200, 5);
const LIMITS = steps(MIN_LIMIT, MAX_LIMIT);

/** One turn of a rhythm as a line. */
function Trace({ rhythm }: { rhythm: Rhythm }) {
  const points = Array.from({ length: 61 }, (_, i) => `${i},${19 - 16 * (heightAt(rhythm, Math.min(i / 60, 0.999)) ?? 0)}`);
  return (
    <svg aria-hidden="true" viewBox="0 0 60 22">
      <polyline points={points.join(' ')} />
    </svg>
  );
}
