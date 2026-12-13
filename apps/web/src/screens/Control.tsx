import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device, Mode } from '../api/client';
import { clamp, levelForTravel, levelWord, ridgeLoad, stepLevel } from '../control/gesture';
import type { ControlSession, ControlState } from '../control/session';
import { clockTime, modeLabel, pad } from '../ui/format';
import { Icon } from '../ui/icons';
import { drawPressed, PRINT_H, PRINT_W } from '../ui/ink';
import { Sheet } from '../ui/sheet';

type Props = {
  session: ControlSession;
  state: ControlState;
  devices: Device[];
  onDevice: (id: string) => void;
  onLink: () => void;
};

const ALL_MODES: readonly Mode[] = ['vibrate', 'sound', 'shock'];

export function Control({ session, state, devices, onDevice, onLink }: Props) {
  const { device } = session;
  const owner = device.ownerName;
  const lost = state.link === 'lost';
  const word = levelWord(state.level, device.cap);
  const [confirmElectro, setConfirmElectro] = useState(false);

  useEffect(() => {
    setConfirmElectro(false);
  }, [device.id]);

  const status = lost
    ? 'Último nivel confirmado'
    : state.link === 'connecting'
      ? 'Conectando…'
      : state.mode === null
        ? 'Elige un modo'
        : state.holding
          ? state.atCap
            ? 'En contacto · Tope'
            : 'En contacto'
          : device.isOwner
            ? 'En reposo · Sin tope'
            : 'Acordado · En reposo';

  const pickMode = (mode: Mode) => {
    if (mode === 'shock' && !state.electroArmed) {
      setConfirmElectro(true);
      return;
    }
    session.selectMode(mode);
  };

  return (
    <section
      class={
        'control' +
        (lost ? ' offline' : '') +
        (state.atCap ? ' wall' : '') +
        (state.mode === 'shock' ? ' electro-active' : '')
      }
      aria-labelledby="who"
    >
      <div class="identity">
        <div class="meta">
          <span class="folio">{device.isOwner ? 'Tu dispositivo' : 'La huella'}</span>
          <button class="chip" onClick={onLink} aria-label={`Estado del enlace: ${linkLabel(state)}`}>
            <i class="dot" />
            <span>{linkLabel(state)}</span>
            <Icon name="chevron" class="small" />
          </button>
        </div>
        <h1 class="name" id="who">
          {device.isOwner ? (
            <>
              Tu <i>huella</i>
            </>
          ) : (
            <>
              Con <i>{owner}</i>
            </>
          )}
        </h1>
        <label class="device">
          <Icon name="band" class="small" />
          <span class="visually-hidden">Dispositivo</span>
          <select value={device.id} onChange={(e) => onDevice(e.currentTarget.value)} disabled={state.holding}>
            {devices.map((d) => (
              <option value={d.id} key={d.id}>
                {d.isOwner ? `${d.name} (tuyo)` : `${d.name} de ${d.ownerName}`}
              </option>
            ))}
          </select>
          <Icon name="chevron" class="small" />
        </label>
        <div class="modes" role="radiogroup" aria-label="Modo de salida">
          {ALL_MODES.filter((m) => session.modes.includes(m)).map((m) => {
            const active = state.mode === m;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                class={'mode-pill' + (m === 'shock' ? ' mode-electro' : '') + (active ? ' active' : '')}
                disabled={state.holding}
                onClick={() => pickMode(m)}
              >
                {m === 'shock' && <span class="mode-dot" aria-hidden="true" />}
                <span>{modeLabel[m]}</span>
              </button>
            );
          })}
        </div>
        {session.modes.length === 0 && (
          <p class="sub">Tu permiso actual es solo de lectura.</p>
        )}
        <div class="reading">
          <div class="number" aria-hidden="true">
            {pad(state.level)}
            <small>%</small>
          </div>
          <div>
            <div class="word" aria-hidden="true">
              {word}
            </div>
            <div class="read-state">{status}</div>
          </div>
          <p class="visually-hidden" role="status">
            {`${state.level} %, ${word}. ${state.mode ? modeLabel[state.mode] : 'Sin modo'}. ${status}.`}
          </p>
        </div>
        {lost && (
          <p class="last" role="alert">
            Última confirmación a las {clockTime(state.ackAt)} · {state.acknowledged} %
          </p>
        )}
        <div class="ledger">
          <div>
            <span>Modo activo</span>
            <b>{state.mode ? modeLabel[state.mode] : 'Sin elegir'}</b>
          </div>
          <div>
            <span>Nivel de partida</span>
            <b>
              {device.start} % · {levelWord(device.start, device.cap)}
            </b>
          </div>
          {!device.isOwner && (
            <div>
              <span>Tope de {owner}</span>
              <b>
                {device.cap} % · {levelWord(device.cap, device.cap)}
              </b>
            </div>
          )}
          <div>
            <span>Confirmado por el dispositivo</span>
            <b>
              {state.acknowledged} % · {clockTime(state.ackAt)}
            </b>
          </div>
        </div>
      </div>
      <div class="plate">
        <Print session={session} state={state} owner={owner} />
        <p class="caption" aria-hidden="true">
          <strong>
            {lost
              ? 'Enlace interrumpido'
              : state.mode === null
                ? 'Elige modo para empezar'
                : state.holding
                  ? state.atCap
                    ? `Tope de ${owner}`
                    : `En contacto · ${modeLabel[state.mode]}`
                  : 'Mantén la huella'}
          </strong>
          <span>
            {lost
              ? 'La huella conserva el último nivel confirmado.'
              : state.holding
                ? 'Suelta para parar.'
                : device.isOwner
                  ? 'Sube hasta 100 %. Suelta para parar.'
                  : 'Sube hacia el tope. Suelta para parar.'}
          </span>
        </p>
        <Stepper session={session} state={state} />
        <div class="plate-footer" aria-hidden="true">
          <span>ConCurrent</span>
          <span>{state.mode ? modeLabel[state.mode] : 'Solo lectura'}</span>
        </div>
      </div>
      {confirmElectro && (
        <Sheet title="Activar Electro" onClose={() => setConfirmElectro(false)}>
          <p>
            Electro envía estimulación eléctrica al dispositivo{' '}
            {device.isOwner ? 'tuyo (sin tope propio, hasta 100 %)' : `de ${owner} (hasta el tope del ${device.cap} %)`}.
          </p>
          <p>
            Esta confirmación dura solo esta sesión. Soltar la huella o pulsar Parar detiene la salida al momento.
          </p>
          <div class="actions">
            <button
              class="action danger"
              onClick={() => {
                session.selectMode('shock', { confirmElectro: true });
                setConfirmElectro(false);
              }}
            >
              Usar Electro en esta sesión
            </button>
            <button class="plain" onClick={() => setConfirmElectro(false)}>
              Cancelar
            </button>
          </div>
        </Sheet>
      )}
    </section>
  );
}

function linkLabel(s: ControlState) {
  return s.link === 'up' ? 'Enlazado' : s.link === 'connecting' ? 'Conectando' : 'Sin enlace';
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The print itself: pointer hold and drag, or Space/Enter hold with arrow keys. */
function Print({ session, state, owner }: { session: ControlSession; state: ControlState; owner: string }) {
  const { device } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const touch = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number | string; startY: number; start: number; contactY: number; pressure: number } | null>(null);
  const frame = useRef(0);

  const paint = () => {
    frame.current = 0;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const s = session.state;
    // Frozen when the link is lost: the last drawn print stays, nothing implies health.
    if (s.link === 'lost') return;
    const d = drag.current;
    const pressed = s.holding && d && !reducedMotion();
    drawPressed(ctx, d?.contactY ?? 0.57, pressed ? ridgeLoad(d.pressure, s.level, device.cap) : null);
  };
  const redraw = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  };
  useEffect(() => {
    redraw();
  }, [state.level, state.holding, state.link]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const end = (id: number | string) => {
    if (drag.current?.id !== id) return;
    drag.current = null;
    session.release();
  };

  // Leaving the page or the window must never leave a hold running.
  useEffect(() => {
    const stop = () => {
      drag.current = null;
      session.release();
    };
    const onHidden = () => document.hidden && stop();
    addEventListener('blur', stop);
    addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      removeEventListener('blur', stop);
      removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [session]);

  const lost = state.link === 'lost';
  const canHold = state.link === 'up' && state.mode !== null;
  return (
    <div class="field">
      <span aria-hidden="true" class="cross a">
        +
      </span>
      <span aria-hidden="true" class="cross b">
        +
      </span>
      <button
        ref={touch}
        class="touch"
        aria-label={
          device.isOwner
            ? 'Huella. Mantén pulsado para enviar a tu dispositivo; suelta para parar. Con teclado, mantén espacio y usa las flechas arriba y abajo.'
            : `Huella. Mantén pulsado para enviar a ${owner}; suelta para parar. Con teclado, mantén espacio y usa las flechas arriba y abajo.`
        }
        aria-pressed={state.holding}
        aria-disabled={!canHold}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return;
          const r = e.currentTarget.getBoundingClientRect();
          if (!session.press()) return;
          drag.current = {
            id: e.pointerId,
            startY: e.clientY,
            start: session.state.level,
            contactY: clamp((e.clientY - r.top) / r.height),
            pressure: e.pressure || 0.5,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const r = e.currentTarget.getBoundingClientRect();
          d.contactY = clamp((e.clientY - r.top) / r.height);
          d.pressure = e.pressure || 0.5;
          session.move(levelForTravel((d.startY - e.clientY) / r.height, d.start, device.cap));
          redraw();
        }}
        onPointerUp={(e) => end(e.pointerId)}
        onPointerCancel={(e) => end(e.pointerId)}
        onLostPointerCapture={(e) => end(e.pointerId)}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ([' ', 'Enter', 'ArrowUp', 'ArrowDown'].includes(e.key)) e.preventDefault();
          if (!e.repeat && (e.key === ' ' || e.key === 'Enter') && !drag.current && session.press()) {
            drag.current = { id: e.key, startY: 0, start: session.state.level, contactY: 0.57, pressure: 0.5 };
          }
          if (typeof drag.current?.id === 'string') {
            if (e.key === 'ArrowUp') session.move(stepLevel(session.state.level, 1, device.cap));
            if (e.key === 'ArrowDown') session.move(stepLevel(session.state.level, -1, device.cap));
          }
        }}
        onKeyUp={(e) => end(e.key)}
        onBlur={() => drag.current && end(drag.current.id)}
      >
        <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />
      </button>
      {!device.isOwner && (
        <div class="mark" aria-hidden="true">
          <span>Tope de {owner}</span>
          <b>{device.cap} %</b>
        </div>
      )}
      {lost && (
        <span class="frozen" aria-hidden="true">
          Congelada
        </span>
      )}
    </div>
  );
}

/**
 * The same control without the gesture: choose a level with − and +, then hold Enviar.
 * Same cap clamp, same rule that releasing stops.
 */
function Stepper({ session, state }: { session: ControlSession; state: ControlState }) {
  const { device } = session;
  const [target, setTarget] = useState(device.start);
  useEffect(() => setTarget(device.start), [device.id]);
  const held = useRef<number | string | null>(null);
  const shown = state.holding ? state.level : target;
  const step = (delta: number) => {
    const next = stepLevel(shown, delta, device.cap);
    setTarget(next);
    if (state.holding) session.move(next);
  };
  const begin = (id: number | string) => {
    if (held.current !== null) return;
    if (session.press(target)) held.current = id;
  };
  const end = (id: number | string) => {
    if (held.current !== id) return;
    held.current = null;
    session.release();
  };
  const up = state.link === 'up' && state.mode !== null;
  return (
    <div class="stepper" role="group" aria-label="Control sin gesto">
      <button class="step" aria-label="Bajar un nivel" onClick={() => step(-1)} disabled={!up || shown <= 0}>
        −
      </button>
      <output class="step-value" aria-live="polite">
        {shown} %<small>{levelWord(shown, device.cap)}</small>
      </output>
      <button
        class="step"
        aria-label={device.isOwner ? 'Subir un nivel, hasta el 100 %' : `Subir un nivel, hasta el tope del ${device.cap} %`}
        onClick={() => step(1)}
        disabled={!up || shown >= device.cap}
      >
        +
      </button>
      <button
        class="hold"
        aria-pressed={state.holding && held.current !== null}
        aria-disabled={!up}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          begin(e.pointerId);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => end(e.pointerId)}
        onPointerCancel={(e) => end(e.pointerId)}
        onLostPointerCapture={(e) => end(e.pointerId)}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          if (!e.repeat) begin(e.key);
        }}
        onKeyUp={(e) => end(e.key)}
        onBlur={() => held.current !== null && end(held.current)}
      >
        Mantener para enviar
      </button>
    </div>
  );
}
