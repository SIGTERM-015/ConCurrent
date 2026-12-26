import { useEffect, useRef, useState } from 'preact/hooks';
import type { Device, Mode } from '../api/client';
import { clamp, levelForTravel, levelWord, ownerLevelForTravel, ridgeLoad } from '../control/gesture';
import type { ControlSession, ControlState } from '../control/session';
import { useHold } from '../control/useHold';
import { clockTime, modeLabel, pad } from '../ui/format';
import { Icon } from '../ui/icons';
import { drawPressed, PRINT_H, PRINT_W, printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

type Props = {
  session: ControlSession;
  state: ControlState;
  online: boolean | null;
  devices: Device[];
  onDevice: (id: string) => void;
  onLink: () => void;
  onCheck: () => void;
};

const capName = (device: Device) => (device.ownerName ? `Tope de ${device.ownerName}` : 'Tope acordado');

function linkLabel(state: ControlState, online: boolean | null) {
  if (state.link === 'ended') return 'Sin acceso';
  if (state.link === 'lost') return 'Sin enlace';
  if (state.link === 'connecting') return 'Conectando';
  if (state.simulated) return 'Simulador';
  return online === false ? 'Aparato apagado' : 'Enlazado';
}

function statusLine(state: ControlState, device: Device) {
  if (state.link === 'lost' || state.link === 'ended')
    return state.ackAt === null ? 'Todavía no he podido enlazar' : 'Último nivel confirmado';
  if (state.link === 'connecting') return 'Conectando…';
  if (state.holding) return state.atCap ? 'En contacto · Tope' : 'En contacto';
  if (state.acknowledged > 0) return `En marcha ahora · ${state.acknowledged} %`;
  if (state.mode === null) return device.grant.shock ? 'Elige un modo' : 'Solo mirar';
  return device.owner ? 'En reposo · Sin tope' : 'En reposo';
}

function captionOf(state: ControlState, device: Device, online: boolean | null): [string, string] {
  const electro = state.mode === 'shock';
  if (state.link === 'ended') return ['Ya no tienes acceso', 'Pregunta a quien te invitó.'];
  if (state.link === 'lost') return ['Enlace interrumpido', 'Sigo intentándolo. Nada se enviará solo al volver.'];
  if (state.holding)
    return [state.atCap ? capName(device) : electro ? 'Descargando' : `En contacto · ${modeLabel[state.mode!]}`, 'Suelta para parar.'];
  if (state.notice) return ['No se envía nada', state.notice];
  if (state.mode === null)
    return device.grant.shock
      ? ['Elige un modo', 'Aquí solo puedes usar Electro.']
      : ['Puedes mirar, no tocar', `${device.ownerName ?? 'Quien te invitó'} decide qué puedes usar.`];
  if (online === false && !state.simulated) return ['El aparato está apagado', 'O se ha quedado sin red.'];
  return [
    electro ? 'Mantén para descargar' : 'Mantén la huella',
    `Empieza en ${state.level} %. Suelta para parar.`,
  ];
}

export function Control({ session, state, online, devices, onDevice, onLink, onCheck }: Props) {
  const { device } = session;
  const [confirming, setConfirming] = useState(false);
  const frozen = state.link === 'lost' || state.link === 'ended';
  const off = online === false && !state.simulated && !frozen;
  const word = levelWord(state.level, device.cap);
  const status = statusLine(state, device);
  const [caption, hint] = captionOf(state, device, online);

  const pickMode = (mode: Mode) => {
    if (mode === 'shock' && !state.electroArmed) setConfirming(true);
    else session.selectMode(mode);
  };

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
          <span class="folio">{device.owner ? 'Tu aparato' : 'La huella'}</span>
          <button class="chip" onClick={onLink} aria-label={`Estado del enlace: ${linkLabel(state, online)}`}>
            <i class="dot" />
            <span>{linkLabel(state, online)}</span>
            <Icon name="chevron" class="small" />
          </button>
        </div>
        <h1 class="name" id="who">
          {device.owner ? (
            <>
              Tu <i>huella</i>
            </>
          ) : device.ownerName ? (
            <>
              Con <i>{device.ownerName}</i>
            </>
          ) : (
            <span class="long">
              Un mando <i>compartido</i>
            </span>
          )}
        </h1>
        {devices.length > 1 ? (
          <label class="device">
            <Icon name="band" class="small" />
            <span class="visually-hidden">Aparato</span>
            <select value={device.id} onChange={(e) => onDevice(e.currentTarget.value)} disabled={state.holding}>
              {devices.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.owner ? `${d.name} (tuyo)` : d.ownerName ? `${d.name} de ${d.ownerName}` : d.name}
                </option>
              ))}
            </select>
            <Icon name="chevron" class="small" />
          </label>
        ) : (
          <p class="device">
            <Icon name="band" class="small" />
            {device.name}
          </p>
        )}
        {session.modes.length > 0 && (
          <div class="modes" role="group" aria-label="Modo">
            {session.modes.map((m) => (
              <button
                key={m}
                aria-pressed={state.mode === m}
                class={'mode-pill' + (m === 'shock' ? ' mode-electro' : '') + (state.mode === m ? ' active' : '')}
                disabled={state.holding}
                onClick={() => pickMode(m)}
              >
                {modeLabel[m]}
              </button>
            ))}
          </div>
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
        {frozen && state.ackAt !== null && (
          <p class="last" role="alert">
            Última confirmación a las {clockTime(state.ackAt)} · {state.acknowledged} %
          </p>
        )}
        <div class="ledger">
          {!device.owner && (
            <div>
              <span>{capName(device)}</span>
              <b>
                {device.cap} % · {levelWord(device.cap, device.cap)}
              </b>
            </div>
          )}
          <div>
            <span>{state.simulated ? 'Confirmado por el simulador' : 'Confirmado por el aparato'}</span>
            <b>{state.ackAt === null ? 'Nada todavía' : `${state.acknowledged} % · ${clockTime(state.ackAt)}`}</b>
          </div>
        </div>
      </div>
      <div class="plate">
        <Print session={session} state={state} />
        <div class="caption" role={state.notice ? 'alert' : undefined}>
          <strong>{caption}</strong>
          <span>{hint}</span>
        </div>
        {off ? (
          <button class="plain spaced" onClick={onCheck}>
            Comprobar otra vez
          </button>
        ) : (
          session.modes.length > 0 && <Stepper session={session} state={state} />
        )}
      </div>
      {confirming && (
        <ElectroSheet
          device={device}
          simulated={state.simulated}
          onConfirm={() => {
            session.selectMode('shock', { confirmElectro: true });
            setConfirming(false);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </section>
  );
}

const ARM_MS = 900;

/** Electro asks to be held for a moment. It sends nothing: the next touch on the print does. */
function ElectroSheet({ device, simulated, onConfirm, onClose }: { device: Device; simulated: boolean; onConfirm: () => void; onClose: () => void }) {
  const [filling, setFilling] = useState(false);
  const confirm = useRef(onConfirm);
  confirm.current = onConfirm;
  useEffect(() => {
    if (!filling) return;
    const cancel = () => setFilling(false);
    const timer = setTimeout(() => {
      navigator.vibrate?.(30);
      confirm.current();
    }, ARM_MS);
    addEventListener('blur', cancel);
    return () => {
      clearTimeout(timer);
      removeEventListener('blur', cancel);
    };
  }, [filling]);
  return (
    <Sheet title="Pasar a Electro" onClose={onClose}>
      <p>
        Es una descarga, no una vibración. Empieza en {device.start} %
        {device.owner ? ' y puede llegar a 100 %.' : `. ${capName(device)}: ${device.cap} %.`}
      </p>
      {device.kind === 'pishock' && !simulated && <p>Al soltar puede tardar hasta un segundo en parar.</p>}
      <button
        class={'arm' + (filling ? ' filling' : '')}
        aria-label="Activar Electro"
        onPointerDown={(e) => e.button === 0 && setFilling(true)}
        onPointerUp={() => setFilling(false)}
        onPointerCancel={() => setFilling(false)}
        onPointerLeave={() => setFilling(false)}
        onContextMenu={(e) => e.preventDefault()}
        // Keyboards and screen readers click without a pointer.
        onClick={(e) => e.detail === 0 && onConfirm()}
      >
        <span class="arm-print" style={{ backgroundImage: `url(${printURL()})` }} />
        <span class="arm-ink" style={{ maskImage: `url(${printURL()})` }} />
      </button>
      <p class="arm-caption">Mantén para activar</p>
      <button class="plain big" autoFocus onClick={onClose}>
        Seguir sin Electro
      </button>
    </Sheet>
  );
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The print itself: hold and drag, or hold Space or Enter and use the arrows. */
function Print({ session, state }: { session: ControlSession; state: ControlState }) {
  const { device } = session;
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; startY: number; start: number; contactY: number; pressure: number } | null>(null);
  const frame = useRef(0);
  const hold = useHold(session);

  const paint = () => {
    frame.current = 0;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const { holding, level, mode } = session.state;
    const d = drag.current && session.heldBy(drag.current.id) ? drag.current : null;
    const load = holding && !reducedMotion() ? ridgeLoad(d?.pressure ?? 0.5, level, device.cap) : null;
    drawPressed(ctx, d?.contactY ?? 0.57, load, mode === 'shock');
  };
  const redraw = () => {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  };
  useEffect(redraw, [session, state.level, state.holding, state.mode]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const frozen = state.link === 'lost' || state.link === 'ended';
  return (
    <div class="field">
      <span aria-hidden="true" class="cross a">
        +
      </span>
      <span aria-hidden="true" class="cross b">
        +
      </span>
      <button
        class="touch"
        aria-label={`Huella. Mantén pulsado para enviar${state.simulated ? ' al simulador' : ''}; suelta para parar. Con teclado, mantén espacio y usa las flechas arriba y abajo.`}
        aria-pressed={state.holding}
        aria-disabled={state.link !== 'up' || state.mode === null}
        onPointerDown={(e) => {
          if (!hold.pointerDown(e)) return;
          const r = e.currentTarget.getBoundingClientRect();
          drag.current = {
            id: e.pointerId,
            startY: e.clientY,
            start: session.state.level,
            contactY: clamp((e.clientY - r.top) / r.height),
            pressure: e.pressure || 0.5,
          };
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId || !session.heldBy(d.id)) return;
          const r = e.currentTarget.getBoundingClientRect();
          d.contactY = clamp((e.clientY - r.top) / r.height);
          d.pressure = e.pressure || 0.5;
          const travel = (d.startY - e.clientY) / r.height;
          session.move(device.owner ? ownerLevelForTravel(travel, d.start) : levelForTravel(travel, d.start, device.cap));
          redraw();
        }}
        onKeyDown={(e) => {
          hold.keyDown(e);
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          session.step(e.key === 'ArrowUp' ? 1 : -1);
        }}
        {...hold.ends}
      >
        <canvas ref={canvas} aria-hidden="true" width={PRINT_W} height={PRINT_H} />
      </button>
      {!device.owner && session.modes.length > 0 && (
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

/** The same control without the gesture: choose the level with − and +, then hold. */
function Stepper({ session, state }: { session: ControlSession; state: ControlState }) {
  const { device } = session;
  const hold = useHold(session);
  const up = state.link === 'up' && state.mode !== null;
  return (
    <div class="stepper" role="group" aria-label="Control sin gesto">
      <button class="step" aria-label="Bajar un nivel" onClick={() => session.step(-1)} disabled={!up || state.level <= 0}>
        −
      </button>
      <button class="step" aria-label="Subir un nivel" onClick={() => session.step(1)} disabled={!up || state.level >= device.cap}>
        +
      </button>
      <button class="hold" aria-pressed={state.holding} aria-disabled={!up} onPointerDown={hold.pointerDown} onKeyDown={hold.keyDown} {...hold.ends}>
        Mantener al {state.level} %
      </button>
    </div>
  );
}
