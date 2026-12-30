import { WARNING } from '@concurrent/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Device } from '../api/client';
import { z } from 'zod';
import { clamp, levelForShare, levelForTravel, levelWord, ownerLevelForTravel, shareShown, shareToKeep } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState, type Grip } from '../control/session';
import { band, canUseBand, grows, heartPlayer, MAX_LIMIT, MIN_LIMIT, RULES, type BandState, type Rule } from '../control/heart';
import { draw, heightAt, levelForRing, maxTapMs, MIN_TAP_MS, player, RHYTHMS, ringLevels, tapMs, TOUCHES, type Rhythm, type Touch } from '../control/touch';
import { steps, timeStops } from '../control/stops';
import { useHold } from '../control/useHold';
import { choose, onlyUsb } from '../control/way';
import { GAMES, playable, type Game } from '../games/logic';
import { useChanges } from '../ui/changes';
import { Dial, type Knob } from '../ui/dial';
import { clockTime, gameLabel, modeLabel, number, pad, pageLabel, PAUSED, percent, rhythmLabel, ruleLabel, secondsText, touchLabel, untilText, wayLabel } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { ModePick } from '../ui/modes';
import { Chooser, whose } from './Chooser';
import { HISTORY } from './History';
import { Answer, OnPrint, useGame, type Table } from './Games';
import { troubleOf } from './Together';
import { lostWay } from './ChooseWay';
import { drawInk, PRINT_H, PRINT_W } from '../ui/ink';
import { Heading, hrefTo } from '../ui/screen';
import { storedJson } from '../ui/stored';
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
  /** The panel without the server: there is no history to read, and no strip that says that it is paused. */
  offline: boolean;
  /** The owner taps the light, or wants several on at once. */
  onWorn: () => void;
  onPutOn: () => Promise<void>;
};

/** The end of the levels that this person has here. Whose limit it is stands under the name. */
const maxText = (cap: number) => t(`máx. ${percent(cap)}`, `max ${percent(cap)}`);
const capName = (device: Device) => (device.ownerName ? t(`Límite de ${device.ownerName}`, `${device.ownerName}'s limit`) : t('Límite', 'Limit'));
const isFrozen = ({ link }: ControlState) => link === 'lost' || link === 'ended';

/**
 * Why nobody can use the print now, or null. It goes on the print itself, and nowhere else. The first that is true wins.
 * `bad` is what somebody has to mend.
 */
function stampOf(state: ControlState, device: Device, online: boolean | null): { text: string; bad: boolean } | null {
  if (state.link === 'ended') return { text: t('Sin acceso', 'No access'), bad: true };
  if (state.link === 'lost') return { text: t('Sin conexión', 'Offline'), bad: true };
  if (!device.worn) return { text: t('Quitado', 'Not worn'), bad: false };
  if (state.holding || state.link === 'connecting') return null;
  if (device.grant.paused) return { text: PAUSED, bad: false };
  if (state.mode === null && !device.grant.shock) return { text: t('Solo mirar', 'View only'), bad: false };
  if (state.busy && !device.owner) return { text: t('Ocupado', 'Busy'), bad: false };
  if (state.simulated) return null;
  const lost = online === false && onlyUsb(device) ? 'usb' : online !== false && lostWay(device);
  if (lost) return { text: t(`Sin ${wayLabel[lost]}`, `No ${wayLabel[lost]}`), bad: true };
  return online === false ? { text: t('Apagado', 'Off'), bad: true } : null;
}

/** What the light says beside the name while the print can be used. Green is that an order would be felt. `running` is what others are sending. */
function lightOf(state: ControlState, device: Device, stamped: boolean, offline: boolean, running: string): [string, string] | null {
  if (state.holding) return ['busy', state.warning ? t('Vibrando', 'Vibrating') : t('Enviando', 'Sending')];
  if (isFrozen(state) || !device.worn) return null;
  if (state.link === 'connecting') return ['', t('Conectando', 'Connecting')];
  if (device.owner && state.busy) return ['busy', [t('En uso', 'In use'), running].filter(Boolean).join(' · ')];
  // The owner still wears it, and can take it off.
  if (stamped) return device.owner ? ['', t('Puesto', 'Worn')] : null;
  if (running) return ['busy', `${t('En marcha', 'Running')} · ${running}`];
  if (state.simulated) return ['', t('Simulador', 'Simulator')];
  // The strip at the top says so already, except without the server.
  if (device.paused) return ['half', offline ? PAUSED : t('Puesto', 'Worn')];
  return ['good', t('Puesto', 'Worn')];
}

/** The line under the print: what there is to know. With nothing wrong it is empty, at rest and while something is sent. `gone` is that the stamp says already that no way is left. */
function lineOf(state: ControlState, device: Device, how: How, heart: BandState, table: Table, gone: boolean): [string, string] {
  if (state.link === 'ended') return ['', t('Pregunta a quien te invitó', 'Ask whoever invited you')];
  if (state.link === 'lost') return [t('Reconectando…', 'Reconnecting…'), state.ackAt === null ? '' : t(`Último nivel confirmado, a las ${clockTime(state.ackAt)}`, `Last confirmed level, at ${clockTime(state.ackAt)}`)];
  if (!device.worn) return ['', ''];
  if (state.holding && state.warning) return ['', nextText(state, how, table)];
  if (state.holding && how.touch === 'games') return table.caption;
  if (state.holding) return ['', how.touch === 'heart' ? pulseText(heart) : ''];
  if (device.grant.paused) return ['', device.pausedUntil ? untilText(device.pausedUntil) : ''];
  // Whatever the last hold ended with, this is why, and it is said once.
  if (state.notice) return ['', gone ? '' : state.notice];
  if (state.busy) return ['', device.owner ? t('Toca para tomar el control', 'Touch to take over') : ''];
  if (state.mode === null && device.grant.shock) return [t('Elige un modo', 'Pick a mode'), ''];
  if (how.touch === 'games') return table.caption;
  return ['', how.touch === 'heart' && heart.link === 'on' ? pulseText(heart) : how.touch === 'heart' && heart.link === 'off' ? (heart.problem ?? '') : ''];
}

/** How strong the shock after the vibration will be. */
function nextText({ level }: ControlState, { touch, rule, low, high }: How, { secret }: Table) {
  if (secret) return t('Luego, descarga', 'Then the shock');
  const next = touch === 'rhythm' || (touch === 'heart' && grows(rule)) ? percent(`${low}–${high}`) : percent(touch === 'heart' ? high : level);
  return t(`Luego, descarga al ${next}`, `Then the shock, at ${next}`);
}
const pulseText = ({ link, bpm }: BandState) => {
  if (link !== 'on') return t('Pulsera desconectada', 'Band disconnected');
  return bpm === null ? t('Sin pulso todavía', 'No pulse yet') : t(`${bpm} pulsaciones`, `${bpm} bpm`);
};

/** How the print answers a touch, and what each way needs to know. `warn` is the vibration this person wants before their shocks. */
type How = { touch: Touch; rhythm: Rhythm; low: number; high: number; ms: number; speed: number; rule: Rule; limit: number; game: Game; warn: number | null };
/** What this browser keeps. With `shares` the two ends of the range are shares, and not levels. */
type Kept = How & { shares: boolean };
/** Each part is looked at when it is read, so that one from another version does not lose the rest. */
const stored = storedJson('concurrent-touch', z.custom<Partial<Kept>>((saved) => typeof saved === 'object' && saved !== null), {});
/** `all` are the devices that go together, the one that leads first. A game reaches each of them, so each has to allow games. */
const touches = (all: readonly Device[]) => TOUCHES.filter((touch) => (touch === 'heart' ? canUseBand() : touch !== 'games' || all.every(playable)));

function savedHow(all: readonly Device[]): Kept {
  const first: Kept = { touch: 'slide', rhythm: 'wave', low: 10, high: 40, ms: 1000, speed: 100, rule: 'beats', limit: 120, game: 'roulette', warn: null, shares: false };
  const saved = stored.read();
  first.shares = saved.shares === true;
  for (const k of ['low', 'high', 'ms', 'speed', 'limit', 'warn'] as const) if (typeof saved[k] === 'number') first[k] = saved[k];
  if (touches(all).includes(saved.touch!)) first.touch = saved.touch!;
  if (RHYTHMS.includes(saved.rhythm!)) first.rhythm = saved.rhythm!;
  if (RULES.includes(saved.rule!)) first.rule = saved.rule!;
  if (GAMES.includes(saved.game!)) first.game = saved.game!;
  return first;
}

/** What each one gets and how far it goes, those that get the same together. The ones with the same cap always do. */
function eachOf(session: ControlSession, others: readonly ControlSession[], levels: readonly number[]) {
  const all = new Map<number, { cap: number; names: string[]; text: string }>();
  for (const s of [session, ...others]) {
    const { cap, name } = s.device;
    const same = all.get(cap);
    if (same) same.names.push(name);
    else all.set(cap, { cap, names: [name], text: levels.map((level) => (s === session ? level : session.levelOf(s, level))).join('–') });
  }
  return [...all.values()].map(({ cap, names, text }) => ({ cap, names: names.join(', '), text }));
}

export function Control({ session, state, online, devices, others, offline, onChoose, onCheck, onWorn, onPutOn }: Props) {
  const { device } = session;
  /** As it is now. A session keeps the one it began with, and a pause does not start another. */
  const now = devices.find((d) => d.id === device.id) ?? device;
  const { cap } = device;
  /**
   * Several go together, and not all of them up to 100. Then every number here is a share of what each one allows. What moves
   * and what is sent is always a level of the one that leads.
   */
  const shares = others.length > 0 && [session, ...others].some((s) => s.device.cap !== 100);
  const shown = (level: number) => (shares ? shareShown(level, cap) : level);
  const together = [device, ...others.map((o) => o.device)];
  const [kept, keep] = useState(() => savedHow(together));
  const levelKept = (n: number) => (shares || kept.shares ? levelForShare(n, cap) : Math.min(n, cap));
  const how: Kept = {
    ...kept,
    shares,
    touch: touches(together).includes(kept.touch) ? kept.touch : 'slide',
    ms: Math.min(kept.ms, maxTapMs(device)),
    high: levelKept(kept.high),
    low: levelKept(Math.min(kept.low, kept.high)),
  };
  const [choosing, setChoosing] = useState(false);
  /** What this browser keeps of the way is not state. */
  const [, redraw] = useState({});
  useChanges(band);
  const heart = band.state;
  const save = (next: Kept) => {
    keep(next);
    stored.write(next);
  };
  /** Levels, as everything that moves them has. */
  const tune = (change: Partial<How>) => {
    const next = { ...how, ...change };
    const toKeep = (level: number) => (shares ? shareToKeep(level, cap) : level);
    save({ ...next, low: toKeep(next.low), high: toKeep(next.high) });
  };
  // A range was a level and is now a share, or the other way round. It keeps the lower of both, so nobody gets more for it.
  const range = useRef({ shares, low: how.low, high: how.high });
  useLayoutEffect(() => {
    const { shares: before, low, high } = range.current;
    range.current = { shares, low: how.low, high: how.high };
    if (before !== shares) save({ ...kept, low, high, shares });
  });
  // A screen that turns off lifts the finger, and would cut a rhythm short.
  useEffect(() => {
    if (!state.holding) return;
    const lock = navigator.wakeLock?.request('screen').catch(() => null);
    return () => void lock?.then((l) => l?.release());
  }, [state.holding]);
  const frozen = isFrozen(state);
  /** Nobody wears it, so there is nothing to choose or to touch. */
  const away = !device.worn && !frozen;
  const off = online === false && !state.simulated && !frozen && !away;
  /** The hub is not on the cable, so there is nothing to touch until the app says that it is back. */
  const gone = off && !!window.concurrentHub;
  const table = useGame(session, state, how, shown);
  const game = how.touch === 'games' && !frozen && !away ? table : null;
  const secret = game?.secret ?? false;
  /** What this device confirmed is a level of its own, never a share. */
  const running = state.acknowledged > 0 && !secret ? percent(state.acknowledged) : '';
  /** At rest these ways have no single level to show. In the rings it is where the finger lands. */
  const ranged = !state.holding && !frozen && (how.touch === 'random' || how.touch === 'rhythm' || how.touch === 'heart');
  const ringed = !state.holding && !frozen && how.touch === 'rings';
  const single = how.touch === 'heart' && !grows(how.rule);
  /** What the big number is about: what is being sent or, at rest, what the next touch sends. */
  const reading = game ? game.levels : ringed ? [ringLevels(cap)[0]!, cap] : !ranged ? [state.level] : single ? [how.high] : [how.low, how.high];
  const stamp = stampOf(state, now, online);
  const light = lightOf(state, now, stamp !== null, offline, running);
  /** Nothing can be sent until somebody else changes something, so there is nothing to choose either. */
  const idle = away || state.link === 'ended' || (now.grant.paused && !state.holding) || !session.modes.length;
  const [title, detail] = lineOf({ ...state, level: shown(state.level) }, now, { ...how, low: shown(how.low), high: shown(how.high) }, heart, table, !frozen && !!stamp?.bad);
  /** It vibrates, and there is still time to have no shock. */
  const warning = state.holding && state.warning;
  /** With one way there is nothing to choose. */
  const routed = now.ways.length > 1 && !away && session.modes.length > 0;
  const choosable = devices.length > 1 || routed;
  // The last choice went away under the sheet. It must not open by itself when there is one again.
  useEffect(() => void (choosable || setChoosing(false)), [choosable]);
  // Not worn, the button under the print puts this one on, and from then on the light has the rest, also while something is sent.
  const canChange = device.owner && !frozen && !away;
  const Light = canChange ? 'button' : 'p';
  const names = others.map((o) => o.device.name);
  const troubles = others.flatMap((o) => {
    const trouble = troubleOf(o, devices.find((d) => d.id === o.device.id), state.mode);
    return trouble ? [{ session: o, trouble }] : [];
  });
  const trouble = troubles[0] && `${troubles[0].session.device.name}: ${troubles[0].trouble}`;
  /** Those that get nothing are not in it. One that was only cut is back with the next touch. */
  const gets = (o: ControlSession) => (state.holding ? o.state.holding : troubles.every((one) => one.session !== o || one.trouble === o.state.notice));
  const each = shares && !idle && !frozen ? eachOf(session, others.filter(gets), reading) : [];
  const big = game ? String(game.reading) : reading.map((level) => (reading.length > 1 ? shown(level) : pad(shown(level)))).join('–');
  /** Without a link, only a level that was confirmed says anything. */
  const unknown = frozen && state.ackAt === null;
  const said = unknown ? t('Sin nivel confirmado', 'No confirmed level') : secret ? t('Nivel secreto', 'Secret level') : `${percent(reading.map(shown).join('–'))}, ${reading.length > 1 ? touchLabel[how.touch] : levelWord(shown(state.level), shares ? 100 : cap)}`;
  /** Of those that go along, the first that does not do its part. Why the last hold ended goes first. */
  const problem = !state.notice && !idle && !frozen && trouble;

  return (
    <section
      class={
        'control' +
        (frozen ? ' offline' : '') +
        (state.atCap && !secret ? ' wall' : '') +
        (idle ? ' away' : '') +
        (state.holding ? ' holding' : '') +
        (warning ? ' warning' : '') +
        (state.mode === 'shock' ? ' shock-mode' : '')
      }
      aria-labelledby="who"
    >
      <div class="identity">
        <div class="meta">
          <Heading class={'name' + (names.length ? ' along' : '')} id="who" title={pageLabel.Control}>
            {choosable ? (
              <button
                class="who"
                aria-haspopup="dialog"
                onClick={() => {
                  session.release();
                  setChoosing(true);
                }}
              >
                <Names first={device.name} others={names} />
                <Icon name="chevron" />
              </button>
            ) : (
              <Names first={device.name} others={names} />
            )}
          </Heading>
          {light && (
            <Light class="link" onClick={canChange ? onWorn : undefined}>
              <i class={'dot ' + light[0]} />
              {light[1]}
              {canChange && <Icon name="chevron" class="small" />}
            </Light>
          )}
          {!offline && device.owner && (
            <a class="to-history" href={hrefTo('control', 'history')} aria-label={HISTORY}>
              <Icon name="history" />
            </a>
          )}
        </div>
        {!device.owner && <p class="beside">{whose(device)}</p>}
        {!idle && (
          <div class="reading">
            {each.length > 0 ? (
              <div class="each" style={{ '--n': each.length, '--wide': reading.length > 1 ? 1.5 : 1 }} aria-hidden="true">
                {each.map(({ names: who, text, cap: most }) => (
                  <div key={who}>
                    <div class="number">
                      {secret ? '?' : text}
                      <small>%</small>
                    </div>
                    <p>
                      <span>{who}</span> <b>{maxText(most)}</b>
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <>
                {!unknown && (
                  <div class="number" aria-hidden="true">
                    {big}
                    <small>%</small>
                  </div>
                )}
                {cap < 100 && (
                  <b class="max" aria-hidden="true">
                    {maxText(cap)}
                  </b>
                )}
              </>
            )}
            <ModePick modes={session.modes} mode={state.mode} disabled={state.holding || frozen} onPick={(mode) => session.selectMode(mode)} />
            <p class="visually-hidden" role="status">
              {/* The stamp and the line under the print say theirs by themselves. */}
              {!warning && [said, state.mode ? modeLabel[state.mode] : t('Sin modo', 'No mode'), light?.[1]].flatMap((one) => (one ? [`${one}.`] : [])).join(' ')}
              {!secret && !warning && each.map(({ names: who, text }) => ` ${who} ${text}.`).join('')}
              {cap < 100 && ` ${capName(device)}: ${percent(cap)}.`}
            </p>
          </div>
        )}
      </div>
      <div class="plate">
        <Print session={session} state={state} how={how} tune={tune} table={game} away={idle} gone={gone} stamp={stamp} shown={shown} />
        <div class="line">
          <p role={state.notice || frozen ? 'alert' : 'status'}>
            {title && <strong>{title}</strong>}
            {(detail || problem) && <span class={problem && !detail ? 'trouble' : undefined}>{detail || problem}</span>}
          </p>
          {away && device.owner ? (
            <PutOn onPutOn={onPutOn} onSeveral={devices.filter((d) => d.owner && d.spaceId === device.spaceId).length > 1 ? onWorn : null} />
          ) : off && !gone && !state.holding ? (
            <button class="plain" onClick={onCheck}>
              {t('Comprobar otra vez', 'Check again')}
            </button>
          ) : (
            state.mode === 'shock' && !state.holding && !idle && !frozen && !game?.asking && <OwnWarn class="own" value={how.warn} asked={device.grant.warn} owner={device.ownerName} onChange={(warn) => tune({ warn })} />
          )}
        </div>
        {!idle && (
          <>
            {game?.asking && (
              <div class="extra">
                <Answer table={game} />
              </div>
            )}
            {game && !game.asking && (
              <div class="extra games" role="group" aria-label={t('Juego', 'Game')}>
                {GAMES.map((name) => (
                  <button key={name} aria-pressed={name === how.game} disabled={state.holding && name !== how.game} onClick={() => tune({ game: name })}>
                    <Icon name={name} />
                    {gameLabel[name]}
                  </button>
                ))}
              </div>
            )}
            {how.touch === 'heart' &&
              (heart.link === 'on' || state.holding ? (
                <div class="extra rules" role="group" aria-label={t('Qué hace el pulso', 'What the pulse does')}>
                  {RULES.map((rule) => (
                    <button key={rule} aria-pressed={rule === how.rule} onClick={() => tune({ rule })}>
                      {ruleLabel[rule]}
                    </button>
                  ))}
                </div>
              ) : (
                <div class="extra">
                  <button class="plain" disabled={heart.link === 'connecting'} onClick={() => void band.choose()}>
                    {heart.link === 'connecting' ? t('Buscando…', 'Looking…') : t('Conectar pulsera', 'Connect band')}
                  </button>
                </div>
              ))}
            {how.touch === 'rhythm' && (
              <div class="extra rhythms" role="group" aria-label={touchLabel.rhythm}>
                {RHYTHMS.map((rhythm) => (
                  <button key={rhythm} aria-pressed={rhythm === how.rhythm} onClick={() => tune({ rhythm })}>
                    <Trace rhythm={rhythm} />
                    <span>{rhythmLabel[rhythm]}</span>
                  </button>
                ))}
              </div>
            )}
            <div class="touches" role="group" aria-label={t('Forma de tocar', 'Way of touching')}>
              {touches(together).map((touch) => (
                <button key={touch} aria-pressed={touch === how.touch} disabled={state.holding && touch !== how.touch} onClick={() => tune({ touch })}>
                  <Icon name={touch} />
                  <span>{touchLabel[touch]}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {choosing && choosable && (
        <Chooser
          device={now}
          devices={devices}
          others={others}
          mode={state.mode}
          playing={state.way}
          routed={routed}
          onChoose={onChoose}
          onWay={(choice) => (choose(device.id, choice), redraw({}))}
          onClose={() => setChoosing(false)}
        />
      )}
    </section>
  );
}

/** The device that leads and the ones that go along. Each gives way on its own, so that a long name never hides the others. */
function Names({ first, others }: { first: string; others: readonly string[] }) {
  return (
    <>
      <span>{first}</span>
      {others.length > 0 && (
        <>
          <i>{t('y', 'and')}</i>
          <span>{others.length === 1 ? others[0] : t(`${others.length} más`, `${others.length} more`)}</span>
        </>
      )}
    </>
  );
}

/** `onSeveral` is null for who has one. */
function PutOn({ onPutOn, onSeveral }: { onPutOn: () => Promise<void>; onSeveral: (() => void) | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <div class="put-on">
      <button class="action" disabled={busy} onClick={() => (setBusy(true), void onPutOn().finally(() => setBusy(false)))}>
        {t('Me lo pongo', "I'm wearing it")}
      </button>
      {onSeveral && (
        <button class="plain" aria-haspopup="dialog" onClick={onSeveral}>
          {t('Varios', 'Several')}
        </button>
      )}
    </div>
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
    case 'slide':
      return session.press(grip);
    case 'rings':
      return session.press(grip, ring === undefined ? undefined : levelForRing(ring, cap));
    case 'tap':
      return session.play(PLAYING, () => session.state.level, ms);
    case 'random': {
      const one = draw([low, high], ms);
      return session.play(PLAYING, () => one.level, one.ms);
    }
    case 'rhythm':
      return session.play(
        PLAYING,
        player(() => ({ rhythm: how.current.rhythm, speed: how.current.speed, range: [how.current.low, how.current.high] })),
      );
    case 'games':
      table?.touch();
      return false;
    case 'heart':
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
function Print({ session, state, how, tune, table, away, gone, stamp, shown }: { session: ControlSession; state: ControlState; how: How; tune: (change: Partial<How>) => void; table: Table | null; away: boolean; gone: boolean; stamp: ReturnType<typeof stampOf>; shown: (level: number) => number }) {
  const { device } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const finger = useRef({ id: -1, startY: 0, start: 0, x: 0.5, y: 0.57 });
  /** Where the print was when that finger touched it. When it changes its size under the finger, only the finger moves the level. */
  const touched = useRef<DOMRect>(undefined);
  const settings = useRef(how);
  settings.current = how;
  const ring = useRef<number | undefined>(undefined);
  const hold = useHold(session, (grip) => !gone && begin(session, settings, grip, ring.current, table));
  /** It would show in the ink. */
  const secret = useRef(false);
  secret.current = table?.secret ?? false;
  const ink = useRef(shown);
  ink.current = shown;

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
      /** The red ink is already where the shock is. */
      const struck = warnedAt > 0 && holding && !warning;
      warnedAt = warning ? warnedAt || now : 0;
      /** The level that is felt, or the one that comes after the vibration. */
      const next = secret.current ? 50 : ink.current(session.state.level);
      const asked = !holding ? 0 : !warning ? next : now - warnedAt < WARNING.durationMs ? WARNING.intensity : 0;
      const dt = Math.min(50, now - (then || now));
      then = now;
      const target = asked / 100;
      // Up with the finger, down like ink drying.
      const ease = (from: number, to: number) => (still ? to : from + (to - from) * (1 - Math.exp(-dt / (to > from ? 45 : 130))));
      level = struck ? target : ease(level, target);
      press = ease(press, holding ? 1 : 0);
      before = ease(before, warning ? 1 : 0);
      const step = warning ? 0 : Math.floor(asked / 10);
      if (holding && !still && step > shownStep) ripples.push(now);
      shownStep = holding ? step : 0;
      ripples = ripples.filter((at) => now - at < RIPPLE_MS);
      const { x, y } = finger.current;
      const near = warning && !still ? clamp((now - warnedAt - WARNING.durationMs) / (WARNING.leadMs - WARNING.durationMs)) : 0;
      // Let go before the shock, there was only the vibration.
      const vibrates = warning || (!holding && before > 0.01);
      drawInk(ctx, {
        x,
        y,
        level,
        press,
        ripples: ripples.map((at) => (now - at) / RIPPLE_MS),
        mode: vibrates ? 'vibrate' : mode,
        ...(mode === 'shock' && { before: { shown: before, level: next / 100, near } }),
        time: still ? null : now,
      });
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

  const place = (e: PointerEvent & { currentTarget: HTMLElement }, r = e.currentTarget.getBoundingClientRect()) => {
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    finger.current.x = clamp(x);
    finger.current.y = clamp(y);
    ring.current = Math.hypot(x - 0.5, y - 0.5) * 2;
    return r;
  };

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
          const r = place(e);
          e.preventDefault();
          if (table?.asking) {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            return table.mark(1 - finger.current.y);
          }
          if (!hold.pointerDown(e)) return;
          touched.current = r;
          Object.assign(finger.current, { id: e.pointerId, startY: e.clientY, start: session.state.level });
        }}
        onPointerMove={(e) => {
          const f = finger.current;
          if (table?.asking && e.currentTarget.hasPointerCapture(e.pointerId)) {
            place(e);
            return table.mark(1 - f.y);
          }
          if (f.id !== e.pointerId || !session.heldBy(f.id)) return;
          const r = place(e, touched.current);
          if (how.touch === 'rings') session.move(levelForRing(ring.current!, device.cap));
          if (how.touch !== 'slide') return;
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
        // Lifted over a sheet that opened meanwhile, this finger must not tap what is there.
        onTouchEnd={(e) => e.preventDefault()}
      >
        <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />
        {table && <OnPrint table={table} />}
        {how.touch === 'rings' && !away && (
          <span class="rings" aria-hidden="true">
            {ringLevels(device.cap).map((level, i, all) => (
              <i key={i} class={state.holding && state.level === level ? 'on' : ''} style={{ inset: `${50 - (50 * (i + 1)) / all.length}%` }}>
                <b data-level={shown(level)} />
              </i>
            ))}
          </span>
        )}
      </button>
      {!table?.secret && !away && <Dials session={session} state={state} how={how} tune={tune} shown={shown} />}
      {stamp && (
        <span class={'stamp' + (stamp.bad ? ' bad' : '')} role="status">
          {stamp.text}
        </span>
      )}
    </div>
  );
}

const LEVEL = t('Nivel', 'Level');

/** The numbers of a way to touch: how strong at the left of the print, which the big number says, and how long or how fast at the right. They can move while it plays. */
function Dials({ session, state, how, tune, shown }: { session: ControlSession; state: ControlState; how: How; tune: (change: Partial<How>) => void; shown: (level: number) => number }) {
  const { device } = session;
  const { touch, low, high, ms, speed, rule, limit } = how;
  // A ring is already a level.
  if (touch === 'rings') return null;
  const levels = steps(1, device.cap);
  const highest: Knob = { label: t('Nivel más alto', 'Highest level'), stops: levels, value: high, text: percent(shown(high)), onInput: (v) => tune({ high: v, low: Math.min(v, low) }) };
  const lowest: Knob = { label: t('Nivel más bajo', 'Lowest level'), stops: levels, value: low, text: percent(shown(low)), onInput: (v) => tune({ low: v, high: Math.max(v, high) }) };
  /** One level instead of two. */
  const single = (touch === 'heart' && !grows(rule)) || (touch === 'games' && how.game === 'roulette');
  const time: Knob = { label: t('Duración', 'Duration'), stops: timeStops(MIN_TAP_MS, maxTapMs(device)), value: ms, text: secondsText(ms), onInput: (v) => tune({ ms: v }) };
  return (
    <>
      {touch === 'slide' || touch === 'tap' ? (
        <Dial
          side="left"
          disabled={state.link !== 'up' || state.mode === null || device.grant.paused}
          knobs={[{ label: LEVEL, stops: steps(0, device.cap), value: state.level, text: percent(shown(state.level)), onInput: (v) => session.aim(v) }]}
        />
      ) : (
        <Dial side="left" knobs={single ? [{ ...highest, label: LEVEL }] : [highest, lowest]} />
      )}
      {(touch === 'tap' || touch === 'games') && <Dial side="right" name={t('Dura', 'Lasts')} knobs={[time]} />}
      {touch === 'random' && <Dial side="right" name={t('Hasta', 'Up to')} knobs={[time]} />}
      {touch === 'rhythm' && (
        <Dial side="right" name={t('Velocidad', 'Speed')} knobs={[{ label: t('Velocidad', 'Speed'), stops: SPEEDS, value: speed, text: timesText(speed), onInput: (v) => tune({ speed: v }) }]} />
      )}
      {touch === 'heart' && (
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
/** A speed is told apart from a level by how it is written. */
const timesText = (speed: number) => `×${number(speed / 100)}`;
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
