import { useEffect, useRef, useState } from 'preact/hooks';
import type { ApiClient, Device, Mode } from '../api/client';
import { clamp, levelForTravel, levelWord, ownerLevelForTravel } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState, type Grip } from '../control/session';
import { band, canUseBand, grows, heartPlayer, MAX_LIMIT, MIN_LIMIT, RULES, type BandState, type Rule } from '../control/heart';
import { draw, heightAt, levelForRing, MAX_TAP_MS, MIN_TAP_MS, player, RHYTHMS, ringLevels, TOUCHES, type Rhythm, type Touch } from '../control/touch';
import { useHold } from '../control/useHold';
import { clockTime, modeLabel, pad, rhythmLabel, ruleLabel, secondsText, touchLabel } from '../ui/format';
import { Icon } from '../ui/icons';
import { Juegos, playable } from './Juegos';
import { Juntos, troubleOf } from './Juntos';
import { drawInk, PRINT_H, PRINT_W } from '../ui/ink';
import { onTheme } from '../ui/theme';

type Props = {
  api: ApiClient;
  session: ControlSession;
  state: ControlState;
  online: boolean | null;
  devices: Device[];
  /** The ones that go along with this one. */
  others: readonly ControlSession[];
  /** The devices to use from now on, the one that leads first. */
  onChoose: (ids: string[]) => void;
  onCheck: () => void;
};

const capName = (device: Device) => (device.ownerName ? `Tope de ${device.ownerName}` : 'Tope acordado');

function linkLabel(state: ControlState, online: boolean | null) {
  if (state.link === 'ended') return 'Sin acceso';
  if (state.link === 'lost') return 'Sin conexión';
  if (state.link === 'connecting') return 'Conectando';
  if (state.simulated) return 'Simulador';
  return online === false ? 'Aparato apagado' : 'Conectado';
}

function statusLine(state: ControlState, device: Device) {
  if (state.link === 'lost' || state.link === 'ended')
    return state.ackAt === null ? 'Todavía no he podido enlazar' : 'Último nivel confirmado';
  if (state.link === 'connecting') return 'Conectando…';
  if (state.holding) return state.atCap ? 'En contacto · Tope' : state.level === 0 ? 'Pausa' : 'En contacto';
  if (state.acknowledged > 0) return `En marcha ahora · ${state.acknowledged} %`;
  if (device.grant.paused) return 'En pausa';
  if (state.mode === null) return device.grant.shock ? 'Elige un modo' : 'Solo mirar';
  return 'En reposo';
}

function captionOf(state: ControlState, device: Device, online: boolean | null, how: How, heart: BandState): [string, string] {
  const electro = state.mode === 'shock';
  if (state.link === 'ended') return ['Ya no tienes acceso', 'Pregunta a quien te invitó.'];
  if (state.link === 'lost') return ['Enlace interrumpido', 'Sigo intentándolo. Nada se enviará solo al volver.'];
  if (state.holding)
    return [
      state.atCap ? capName(device) : electro ? 'Descargando' : modeLabel[state.mode!],
      how.touch === 'corazon'
        ? `${pulseText(heart)} Toca otra vez para parar.`
        : how.touch === 'ritmo' ? 'Toca otra vez para parar.' : how.touch === 'toque' || how.touch === 'azar' ? '' : 'Suelta para parar.',
    ];
  if (device.grant.paused) return ['En pausa', `${device.ownerName ?? 'Quien te invitó'} lo ha pausado. Podrás seguir cuando lo reanude.`];
  if (state.notice) return ['No se envía nada', state.notice];
  if (state.mode === null)
    return device.grant.shock
      ? ['Elige un modo', 'Aquí solo puedes usar Electro.']
      : ['Puedes mirar, no tocar', `${device.ownerName ?? 'Quien te invitó'} decide qué puedes usar.`];
  if (online === false && !state.simulated) return ['El aparato está apagado', 'O se ha quedado sin red.'];
  if (how.touch === 'toque') return ['Toca la huella', `${state.level} % durante ${secondsText(how.ms)}.`];
  if (how.touch === 'azar') return ['Toca y a ver', `Hasta ${secondsText(how.ms)}.`];
  if (how.touch === 'ritmo') return ['Toca para empezar', 'Sigue solo hasta que toques otra vez.'];
  if (how.touch === 'corazon') {
    if (heart.link === 'connecting') return ['Buscando tu pulsera', ''];
    if (heart.link === 'off') return ['Al ritmo de tu corazón', heart.problem ?? 'Con una pulsera que comparta el pulso, cada latido se siente.'];
    return ['Toca para empezar', `${pulseText(heart)} ${ruleText(how)}`];
  }
  if (how.touch === 'anillos') return ['Mantén un anillo', 'Más fuera, más fuerte.'];
  return ['Mantén la huella', `Empieza en ${state.level} %. Desliza para cambiar.`];
}

const pulseText = ({ link, bpm }: BandState) => (link === 'on' ? (bpm === null ? 'Sin pulso todavía.' : `${bpm} pulsaciones.`) : 'Pulsera desconectada.');
function ruleText({ rule, limit }: How) {
  if (rule === 'late') return 'Un toque por latido.';
  if (rule === 'sube') return 'Más pulso, más fuerte.';
  return rule === 'pasa' ? `Salta al pasar de ${limit}.` : `Salta al bajar de ${limit}.`;
}

/** How the print answers a touch, and what each way needs to know. */
type How = { touch: Touch; rhythm: Rhythm; low: number; high: number; ms: number; speed: number; rule: Rule; limit: number };
const HOW_KEY = 'concurrent-toque';
const touches = () => TOUCHES.filter((touch) => touch !== 'corazon' || canUseBand());

function savedHow(cap: number): How {
  const first: How = { touch: 'arrastre', rhythm: 'ola', low: 10, high: 40, ms: 1000, speed: 100, rule: 'late', limit: 120 };
  try {
    const saved = JSON.parse(localStorage.getItem(HOW_KEY) ?? '{}') as Partial<How>;
    for (const k of ['low', 'high', 'ms', 'speed', 'limit'] as const) if (typeof saved[k] === 'number') first[k] = saved[k];
    if (touches().includes(saved.touch!)) first.touch = saved.touch!;
    if (RHYTHMS.includes(saved.rhythm!)) first.rhythm = saved.rhythm!;
    if (RULES.includes(saved.rule!)) first.rule = saved.rule!;
  } catch {
    /* Private mode, or something else wrote there. */
  }
  const high = Math.min(first.high, cap);
  return { ...first, high, low: Math.min(first.low, high) };
}

export function Control({ api, session, state, online, devices, others, onChoose, onCheck }: Props) {
  const { device } = session;
  const [how, setHow] = useState(() => savedHow(device.cap));
  const [choosing, setChoosing] = useState(false);
  const [playing, setPlaying] = useState(false);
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
  const off = online === false && !state.simulated && !frozen;
  const word = levelWord(state.level, device.cap);
  const status = statusLine(state, device);
  /** At rest these ways have no single level to show. */
  const ranged = !state.holding && !frozen && (how.touch === 'azar' || how.touch === 'ritmo' || how.touch === 'corazon');
  const single = how.touch === 'corazon' && !grows(how.rule);
  const [caption, hint] = captionOf(state, device, online, how, heart);
  const names = others.map((o) => o.device.name);
  const troubles = others.flatMap((o) => {
    const trouble = troubleOf(o, devices.find((d) => d.id === o.device.id)?.online ?? null, state.mode);
    return trouble ? [`${o.device.name}: ${trouble}`] : [];
  });

  return (
    <section
      class={
        'control' +
        (frozen ? ' offline' : '') +
        (state.link === 'up' && !off ? '' : ' unlinked') +
        (state.atCap ? ' wall' : '') +
        (state.holding ? ' holding' : '') +
        (state.mode === 'shock' ? ' electro' : '')
      }
      aria-labelledby="who"
    >
      <div class="identity">
        <div class="meta">
          <h1 class="name" id="who">
            {device.owner ? (
              device.name
            ) : device.ownerName ? (
              <>
                Con <i>{device.ownerName}</i>
              </>
            ) : (
              <>
                Un mando <i>compartido</i>
              </>
            )}
          </h1>
          <p class="link">
            <i class={'dot ' + (frozen || online === false ? 'bad' : state.link === 'up' && !state.simulated ? 'good' : '')} />
            {linkLabel(state, online)}
            {state.link === 'up' && state.ackAt !== null && (
              <small>
                {state.acknowledged} % a las {clockTime(state.ackAt)}
              </small>
            )}
          </p>
        </div>
        {devices.length > 1 ? (
          <div class="devices">
            <label class="device">
              <Icon name="Aparatos" class="small" />
              <span class="visually-hidden">Aparato</span>
              <select value={device.id} onChange={(e) => onChoose([e.currentTarget.value])} disabled={state.holding}>
                {devices.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.owner ? `${d.name} (tuyo)` : d.ownerName ? `${d.name} de ${d.ownerName}` : d.name}
                  </option>
                ))}
              </select>
              <Icon name="chevron" class="small" />
            </label>
            <button class={'device along' + (troubles.length ? ' trouble' : '')} disabled={state.holding} onClick={() => setChoosing(true)}>
              {names.length === 0 ? '+ Otro a la vez' : names.length === 1 ? `y ${names[0]}` : `y ${names.length} más`}
            </button>
          </div>
        ) : (
          !device.owner && (
            <p class="device">
              <Icon name="Aparatos" class="small" />
              {device.name}
            </p>
          )
        )}
        {session.modes.length > 0 && (
          <div class="modes" role="group" aria-label="Modo">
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
        <div class="reading">
          <div class="number" aria-hidden="true">
            {!ranged ? pad(state.level) : single ? how.high : `${how.low}–${how.high}`}
            <small>%</small>
          </div>
          <div>
            <div class="word" aria-hidden="true">
              {!ranged ? word : how.touch === 'azar' ? 'Al azar' : how.touch === 'ritmo' ? rhythmLabel[how.rhythm] : ruleLabel[how.rule]}
            </div>
            <div class="read-state">{status}</div>
          </div>
          {playable(device) && !off && (
            <button class="games" disabled={state.holding || frozen} onClick={() => setPlaying(true)}>
              <Icon name="Juegos" />
              Juegos
            </button>
          )}
          <p class="visually-hidden" role="status">
            {`${state.level} %, ${word}. ${state.mode ? modeLabel[state.mode] : 'Sin modo'}. ${status}.`}
          </p>
        </div>
        {frozen && state.ackAt !== null && (
          <p class="last" role="alert">
            Última confirmación a las {clockTime(state.ackAt)} · {state.acknowledged} %
          </p>
        )}
        {!device.owner && (
          <div class="ledger">
            <span>{capName(device)}</span>
            <b>
              {device.cap} % · {levelWord(device.cap, device.cap)}
            </b>
          </div>
        )}
      </div>
      <div class="plate">
        <Print session={session} state={state} how={how} tune={tune} />
        <div class="caption" role={state.notice ? 'alert' : undefined}>
          <strong>{caption}</strong>
          <span>{(!state.notice && troubles[0]) || hint}</span>
        </div>
        {off ? (
          <button class="plain spaced" onClick={onCheck}>
            Comprobar otra vez
          </button>
        ) : (
          session.modes.length > 0 && (
            <>
              <div class="touches" role="group" aria-label="Forma de tocar">
                {touches().map((touch) => (
                  <button key={touch} aria-pressed={touch === how.touch} disabled={state.holding && touch !== how.touch} onClick={() => tune({ touch })}>
                    {touchLabel[touch]}
                  </button>
                ))}
              </div>
              <div class="extra">
                {(how.touch === 'arrastre' || how.touch === 'toque') && <Stepper session={session} state={state} how={how} />}
                {how.touch === 'corazon' &&
                  (heart.link === 'on' || state.holding ? (
                    <div class="rhythms rules" role="group" aria-label="Qué hace el pulso">
                      {RULES.map((rule) => (
                        <button key={rule} aria-pressed={rule === how.rule} onClick={() => tune({ rule })}>
                          {ruleLabel[rule]}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button class="plain" disabled={heart.link === 'connecting'} onClick={() => void band.choose()}>
                      Conectar pulsera
                    </button>
                  ))}
                {how.touch === 'ritmo' && (
                  <div class="rhythms" role="group" aria-label="Ritmo">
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
      {playing && playable(device) && <Juegos api={api} device={device} onClose={() => setPlaying(false)} />}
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

/** What a touch does. The settings of a rhythm can change while it plays. */
function begin(session: ControlSession, how: { current: How }, grip: Grip, ring?: number): boolean {
  const { touch, low, high, ms } = how.current;
  const { cap } = session.device;
  // A second tap ends what the first one started.
  if (session.heldBy(PLAYING)) return session.release(PLAYING), false;
  switch (touch) {
    case 'arrastre':
      return session.press(grip);
    case 'anillos':
      return session.press(grip, ring === undefined ? undefined : levelForRing(ring, cap));
    case 'toque': {
      const { level } = session.state;
      return session.play(PLAYING, () => level, ms);
    }
    case 'azar': {
      const one = draw([low, high], ms);
      return session.play(PLAYING, () => one.level, one.ms);
    }
    case 'ritmo':
      return session.play(
        PLAYING,
        player(() => ({ rhythm: how.current.rhythm, speed: how.current.speed, range: [how.current.low, how.current.high] })),
      );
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
function Print({ session, state, how, tune }: { session: ControlSession; state: ControlState; how: How; tune: (change: Partial<How>) => void }) {
  const { device } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const finger = useRef({ id: -1, startY: 0, start: 0, x: 0.5, y: 0.57 });
  const settings = useRef(how);
  settings.current = how;
  const ring = useRef<number | undefined>(undefined);
  const hold = useHold(session, (grip) => begin(session, settings, grip, ring.current));

  // One painter that runs while something moves, and rests when nothing does.
  const wake = useRef(() => {});
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const still = reducedMotion();
    let frame = 0, then = 0, level = 0, press = 0, shownStep = 0;
    let ripples: number[] = [];
    const paint = (now: number) => {
      const { holding, level: asked, mode } = session.state;
      const dt = Math.min(50, now - (then || now));
      then = now;
      const target = asked / 100;
      // Up with the finger, down like ink drying.
      const ease = (from: number, to: number) => (still ? to : from + (to - from) * (1 - Math.exp(-dt / (to > from ? 45 : 130))));
      level = ease(level, target);
      press = ease(press, holding ? 1 : 0);
      const step = Math.floor(asked / 10);
      if (holding && !still && step > shownStep) ripples.push(now);
      shownStep = holding ? step : 0;
      ripples = ripples.filter((at) => now - at < RIPPLE_MS);
      const { x, y } = finger.current;
      drawInk(ctx, { x, y, level, press, ripples: ripples.map((at) => (now - at) / RIPPLE_MS), mode, time: still ? null : now });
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

  const place = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    finger.current.x = clamp(x);
    finger.current.y = clamp(y);
    ring.current = Math.hypot(x - 0.5, y - 0.5) * 2;
    return r;
  };

  const frozen = state.link === 'lost' || state.link === 'ended';
  return (
    <div class="field">
      <button
        class="touch"
        aria-label={`Huella. ${touchLabel[how.touch]}${state.simulated ? ', con el simulador' : ''}. Con teclado, usa espacio y las flechas arriba y abajo.`}
        aria-pressed={state.holding}
        aria-disabled={state.link !== 'up' || state.mode === null || device.grant.paused}
        onPointerDown={(e) => {
          place(e);
          e.preventDefault();
          if (!hold.pointerDown(e)) return;
          Object.assign(finger.current, { id: e.pointerId, startY: e.clientY, start: session.state.level });
        }}
        onPointerMove={(e) => {
          const f = finger.current;
          if (f.id !== e.pointerId || !session.heldBy(f.id)) return;
          const r = place(e);
          if (how.touch === 'anillos') session.move(levelForRing(ring.current!, device.cap));
          if (how.touch !== 'arrastre') return;
          const travel = (f.startY - e.clientY) / r.height;
          session.move(device.owner ? ownerLevelForTravel(travel, f.start) : levelForTravel(travel, f.start, device.cap));
        }}
        onKeyDown={(e) => {
          ring.current = undefined;
          hold.keyDown(e);
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          session.step(e.key === 'ArrowUp' ? 1 : -1);
        }}
        {...hold.ends}
      >
        <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />
        {how.touch === 'anillos' && (
          <span class="rings" aria-hidden="true">
            {ringLevels(device.cap).map((level, i, all) => (
              <i key={i} class={state.holding && state.level === level ? 'on' : ''} style={{ inset: `${50 - (50 * (i + 1)) / all.length}%` }}>
                <b data-level={level} />
              </i>
            ))}
          </span>
        )}
      </button>
      <Dials cap={device.cap} how={how} tune={tune} />
      {!device.owner && session.modes.length > 0 && (how.touch === 'arrastre' || how.touch === 'anillos') && (
        <div class="mark" aria-hidden="true">
          <span>{capName(device)}</span>
          <b>{device.cap} %</b>
        </div>
      )}
      {(frozen || state.simulated) && (
        <span class={frozen ? 'frozen' : 'frozen pretend'} aria-hidden="true">
          {frozen ? 'Congelada' : 'Simulador'}
        </span>
      )}
    </div>
  );
}

/** The numbers of a way to touch, standing at both sides of the print. They can move while it plays. */
function Dials({ cap, how, tune }: { cap: number; how: How; tune: (change: Partial<How>) => void }) {
  const { touch, low, high, ms, speed, rule, limit } = how;
  const heart = touch === 'corazon';
  /** One level instead of two. */
  const single = heart && !grows(rule);
  return (
    <>
      {(touch === 'azar' || touch === 'ritmo' || heart) && (
        <div class="dial left" style={{ '--from': single ? 0 : low / cap, '--to': high / cap }}>
          <b>{high} %</b>
          <span>
            <Slide label={single ? 'Nivel' : 'Nivel más alto'} text={`${high} %`} value={high} max={cap} onInput={(v) => tune({ high: v, low: Math.min(v, low) })} />
            {!single && <Slide label="Nivel más bajo" text={`${low} %`} value={low} max={cap} onInput={(v) => tune({ low: v, high: Math.max(v, high) })} />}
          </span>
          {single ? <small>Nivel</small> : <b>{low} %</b>}
        </div>
      )}
      {(touch === 'azar' || touch === 'toque') && (
        <div class="dial right" style={{ '--from': 0, '--to': (ms - MIN_TAP_MS) / (MAX_TAP_MS - MIN_TAP_MS) }}>
          <b>{secondsText(ms)}</b>
          <span>
            <Slide label="Duración" text={secondsText(ms)} value={ms} min={MIN_TAP_MS} max={MAX_TAP_MS} step={100} onInput={(v) => tune({ ms: v })} />
          </span>
          <small>{touch === 'azar' ? 'Hasta' : 'Dura'}</small>
        </div>
      )}
      {touch === 'ritmo' && (
        <div class="dial right" style={{ '--from': 0, '--to': (speed - 25) / 175 }}>
          <b>{speed} %</b>
          <span>
            <Slide label="Velocidad" text={`${speed} %`} value={speed} min={25} max={200} step={5} onInput={(v) => tune({ speed: v })} />
          </span>
          <small>Ritmo</small>
        </div>
      )}
      {heart && (
        <div class="dial right" style={{ '--from': 0, '--to': (limit - MIN_LIMIT) / (MAX_LIMIT - MIN_LIMIT) }}>
          <b>{limit}</b>
          <span>
            <Slide label="Pulsaciones" text={`${limit} pulsaciones por minuto`} value={limit} min={MIN_LIMIT} max={MAX_LIMIT} onInput={(v) => tune({ limit: v })} />
          </span>
          <small>{single ? 'Pulso' : 'Máximo'}</small>
        </div>
      )}
    </>
  );
}

export function Slide({ label, text, onInput, ...range }: { label: string; text: string; value: number; min?: number; max: number; step?: number; onInput: (v: number) => void }) {
  return <input type="range" min={1} {...range} aria-label={label} aria-valuetext={text} onInput={(e) => onInput(Number(e.currentTarget.value))} />;
}

/** One turn of a rhythm as a line. */
function Trace({ rhythm }: { rhythm: Rhythm }) {
  const points = Array.from({ length: 61 }, (_, i) => `${i},${19 - 16 * (heightAt(rhythm, Math.min(i / 60, 0.999)) ?? 0)}`);
  return (
    <svg aria-hidden="true" viewBox="0 0 60 22">
      <polyline points={points.join(' ')} />
    </svg>
  );
}

/** The same control without the gesture: choose the level with − and +, then hold or tap. */
function Stepper({ session, state, how }: { session: ControlSession; state: ControlState; how: How }) {
  const { device } = session;
  const settings = useRef(how);
  settings.current = how;
  const hold = useHold(session, (grip) => begin(session, settings, grip));
  const up = state.link === 'up' && state.mode !== null && !device.grant.paused;
  return (
    <div class="stepper" role="group" aria-label="Control sin gesto">
      <button class="step" aria-label="Bajar un nivel" onClick={() => session.step(-1)} disabled={!up || state.level <= 0}>
        −
      </button>
      <button class="step" aria-label="Subir un nivel" onClick={() => session.step(1)} disabled={!up || state.level >= device.cap}>
        +
      </button>
      <button class="hold" aria-pressed={state.holding} aria-disabled={!up} onPointerDown={hold.pointerDown} onKeyDown={hold.keyDown} {...hold.ends}>
        {how.touch === 'toque' ? 'Enviar' : 'Mantener'} al {state.level} %
      </button>
    </div>
  );
}
