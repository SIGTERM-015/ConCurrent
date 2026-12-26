import { useEffect, useRef, useState } from 'preact/hooks';
import { defaultMode, type ApiClient, type Device, type Mode } from '../api/client';
import { explain } from '../api/errors';
import { clamp, levelWord } from '../control/gesture';
import {
  boundIntensity,
  canPlayGames,
  createRouletteRound,
  DEFAULT_PULSE_MS,
  gameModes,
  ROULETTE_CHAMBERS,
  runRoulettePull,
  scoreGuess,
  sendGuessPulse,
  type GuessScore,
  type RouletteRound,
} from '../games/logic';
import { modeLabel } from '../ui/format';
import { Icon } from '../ui/icons';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';

type Game = 'ruleta' | 'adivina';

export function Juegos({ api, device }: { api: ApiClient; device: Device }) {
  const [open, setOpen] = useState<Game | null>(null);
  const allowed = canPlayGames(device);
  const modes = gameModes(device);
  const playable = allowed && modes.length > 0;

  useEffect(() => {
    setOpen(null);
  }, [device.id]);

  return (
    <section class="side" aria-labelledby="juegos-title">
      <div class="folio">Entre dos</div>
      <h1 id="juegos-title">Juegos</h1>
      <p class="intro">
        {device.owner
          ? 'Rondas de verdad sobre tu aparato. Parar las corta siempre.'
          : `Rondas de verdad, nunca por encima de ${device.cap} %.`}
      </p>
      {!allowed && (
        <div class="band" role="note">
          <p>Tu permiso no incluye juegos.</p>
          <div class="sub">Pídeselo a {device.ownerName ?? 'quien te invitó'}.</div>
        </div>
      )}
      {allowed && modes.length === 0 && (
        <div class="band" role="note">
          <p>Puedes mirar, no tocar.</p>
        </div>
      )}
      <div class="rows">
        <button class="row" onClick={() => setOpen('ruleta')} disabled={!playable}>
          <span class="token">
            <Icon name="wheel" />
          </span>
          <span class="text">
            <strong>Ruleta rusa</strong>
            <small>Seis recámaras. Una dispara lo que acordéis.</small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
        <button class="row" onClick={() => setOpen('adivina')} disabled={!playable}>
          <span class="token">
            <Icon name="wave" />
          </span>
          <span class="text">
            <strong>Adivina la intensidad</strong>
            <small>Una persona envía un nivel. La otra lo marca en la huella.</small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </div>
      {open === 'ruleta' && playable && (
        <Ruleta api={api} device={device} modes={modes} onClose={() => setOpen(null)} />
      )}
      {open === 'adivina' && playable && (
        <Adivina api={api} device={device} modes={modes} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

/** Closing a game in any way stops what it sent. */
function useStopOnLeave(api: ApiClient, device: Device) {
  const { toast } = useShell();
  const sent = useRef(false);
  useEffect(
    () => () => {
      if (sent.current) api.stop(device.id).catch((error) => toast(explain(error)));
    },
    [api, device.id],
  );
  return sent;
}

const randomChamber = () => Math.floor(Math.random() * ROULETTE_CHAMBERS);

function Ruleta({
  api,
  device,
  modes,
  onClose,
}: {
  api: ApiClient;
  device: Device;
  modes: Mode[];
  onClose: () => void;
}) {
  const initialMode = defaultMode(device) ?? modes[0]!;
  const maxIntensity = device.owner ? 100 : device.grant.maxIntensity;
  const maxDurationSec = Math.max(1, Math.min(15, Math.floor(device.owner ? 15 : device.grant.maxDuration)));

  const { toast } = useShell();
  const sent = useStopOnLeave(api, device);
  const [phase, setPhase] = useState<'brief' | 'play'>('brief');
  const [mode, setMode] = useState<Mode>(initialMode);
  const [electroConfirmed, setElectroConfirmed] = useState(false);
  const [intensity, setIntensity] = useState(() => boundIntensity(device.start, device));
  const [durationSec, setDurationSec] = useState(() => Math.min(1, maxDurationSec));
  const [round, setRound] = useState<RouletteRound>(() => createRouletteRound(randomChamber()));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Listo para girar');
  const [error, setError] = useState('');

  const canStart = intensity > 0 && (mode !== 'shock' || electroConfirmed);

  const startRound = () => {
    setRound(createRouletteRound(randomChamber()));
    setStatus('Recámara 1 de 6');
    setError('');
    setPhase('play');
  };

  const pull = async () => {
    if (busy || round.done) return;
    setBusy(true);
    setError('');
    sent.current = true;
    try {
      const res = await runRoulettePull(api, device, round, {
        mode,
        intensity,
        durationMs: durationSec * 1000,
      });
      setRound(res.round);
      if (res.hit) {
        const firedIntensity = res.command && res.command.mode !== 'stop' ? res.command.intensity : intensity;
        setStatus(`Recámara ${res.round.chamber} · Ha salido la activa (${modeLabel[mode]} al ${firedIntensity} %).`);
        toast(`Disparo enviado: ${modeLabel[mode]} al ${firedIntensity} %`);
      } else {
        setStatus(`Recámara ${res.round.chamber} · Vacía.`);
      }
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Ruleta rusa" onClose={onClose}>
      {phase === 'brief' ? (
        <>
          <div class="consequence-box">
            <p>
              Una de cada seis enviará{' '}
              <b>
                {modeLabel[mode]} al {intensity} % ({levelWord(intensity, maxIntensity)})
              </b>{' '}
              durante <b>{durationSec} s</b> a {device.name}.
            </p>
            <p class="sub">Puedes salir en cualquier momento o pulsar Parar arriba.</p>
          </div>
          <label class="formrow">
            <span>Modo</span>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.currentTarget.value as Mode);
                setElectroConfirmed(false);
                // No mode inherits the level chosen for another.
                setIntensity(boundIntensity(device.start, device));
              }}
            >
              {modes.map((m) => (
                <option key={m} value={m}>
                  {modeLabel[m]}
                </option>
              ))}
            </select>
          </label>
          {mode === 'shock' && (
            <label class="formrow">
              <span>Confirmo usar Electro en esta ronda</span>
              <input
                type="checkbox"
                checked={electroConfirmed}
                onChange={(e) => setElectroConfirmed(e.currentTarget.checked)}
              />
            </label>
          )}
          <label class="formrow">
            <span>
              Intensidad · {intensity} % (máx. {maxIntensity} %)
            </span>
            <input
              type="range"
              min={1}
              max={Math.max(1, maxIntensity)}
              value={intensity}
              onInput={(e) => setIntensity(Number(e.currentTarget.value))}
            />
          </label>
          <label class="formrow">
            <span>Duración · {durationSec} s</span>
            <input
              type="range"
              min={1}
              max={maxDurationSec}
              value={durationSec}
              onInput={(e) => setDurationSec(Number(e.currentTarget.value))}
            />
          </label>
          <div class="actions">
            <button class="action" onClick={startRound} disabled={!canStart}>
              Empezar
            </button>
            <button class="plain" onClick={onClose}>
              Salir sin jugar
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Modo: <b>{modeLabel[mode]}</b> · Nivel: <b>{intensity} %</b> · Duración: <b>{durationSec} s</b>.
          </p>
          <div class="chambers" aria-label={`Recámaras: ${round.chamber} de ${ROULETTE_CHAMBERS} probadas`}>
            {Array.from({ length: ROULETTE_CHAMBERS }, (_, idx) => {
              const state = round.history[idx];
              return (
                <span
                  key={idx}
                  class={'chamber' + (state === 'live' ? ' live' : state === 'empty' ? ' empty' : '')}
                  aria-label={`Recámara ${idx + 1}: ${state === 'live' ? 'activa' : state === 'empty' ? 'vacía' : 'sin probar'}`}
                >
                  {idx + 1}
                </span>
              );
            })}
          </div>
          <p class="game-result" aria-live="polite">
            {status}
          </p>
          {error && <p class="error">{error}</p>}
          <div class="actions">
            {round.done ? (
              <button class="action" onClick={() => setPhase('brief')}>
                Configurar otra ronda
              </button>
            ) : (
              <button class="action" onClick={pull} disabled={busy}>
                {busy ? 'Enviando…' : `Probar recámara ${round.chamber + 1}`}
              </button>
            )}
            <button class="plain" onClick={onClose}>
              Salir y parar
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function Adivina({
  api,
  device,
  modes,
  onClose,
}: {
  api: ApiClient;
  device: Device;
  modes: Mode[];
  onClose: () => void;
}) {
  const initialMode = defaultMode(device) ?? modes[0]!;
  const maxIntensity = device.owner ? 100 : device.grant.maxIntensity;

  const { toast } = useShell();
  const sent = useStopOnLeave(api, device);
  const [step, setStep] = useState<'partner' | 'guess' | 'result'>('partner');
  const [mode, setMode] = useState<Mode>(initialMode);
  const [electroConfirmed, setElectroConfirmed] = useState(false);
  const [agreedCap, setAgreedCap] = useState(() => Math.min(maxIntensity, Math.max(20, device.start)));
  const [partnerLevel, setPartnerLevel] = useState(() => Math.min(agreedCap, Math.max(1, device.start)));
  const [sentLevel, setSentLevel] = useState<number | null>(null);
  const [guess, setGuess] = useState<number | null>(null);
  const [score, setScore] = useState<GuessScore | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const canSend = partnerLevel > 0 && partnerLevel <= agreedCap && (mode !== 'shock' || electroConfirmed);

  const sendSecret = async () => {
    if (busy || !canSend) return;
    setBusy(true);
    setError('');
    sent.current = true;
    try {
      const { command } = await sendGuessPulse(api, device, {
        mode,
        level: partnerLevel,
        agreedCap,
        durationMs: DEFAULT_PULSE_MS,
      });
      const actual = command.mode === 'stop' ? 0 : command.intensity;
      setSentLevel(actual);
      setGuess(null);
      setStep('guess');
      toast('Pulso enviado. Turno de adivinar.');
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  const submitGuess = () => {
    if (sentLevel === null || guess === null) return;
    setScore(scoreGuess(sentLevel, guess));
    setStep('result');
  };

  const reset = () => {
    setScore(null);
    setSentLevel(null);
    setError('');
    setStep('partner');
  };

  return (
    <Sheet title="Adivina la intensidad" onClose={onClose}>
      {step === 'partner' && (
        <>
          <p>
            Acordad un tope. Quien envía elige un nivel en secreto, sin pasarse.
          </p>
          <label class="formrow">
            <span>Modo</span>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.currentTarget.value as Mode);
                setElectroConfirmed(false);
                // No mode inherits the level chosen for another.
                setPartnerLevel(Math.min(agreedCap, Math.max(1, device.start)));
              }}
            >
              {modes.map((m) => (
                <option key={m} value={m}>
                  {modeLabel[m]}
                </option>
              ))}
            </select>
          </label>
          {mode === 'shock' && (
            <label class="formrow">
              <span>Confirmo usar Electro en esta ronda</span>
              <input
                type="checkbox"
                checked={electroConfirmed}
                onChange={(e) => setElectroConfirmed(e.currentTarget.checked)}
              />
            </label>
          )}
          <label class="formrow">
            <span>Tope acordado · {agreedCap} %</span>
            <input
              type="range"
              min={1}
              max={Math.max(1, maxIntensity)}
              value={agreedCap}
              onInput={(e) => {
                const nextCap = Number(e.currentTarget.value);
                setAgreedCap(nextCap);
                if (partnerLevel > nextCap) setPartnerLevel(nextCap);
              }}
            />
          </label>
          <label class="formrow">
            <span>Nivel secreto a enviar · {partnerLevel} %</span>
            <input
              type="range"
              min={1}
              max={agreedCap}
              value={partnerLevel}
              onInput={(e) => setPartnerLevel(Number(e.currentTarget.value))}
            />
          </label>
          {error && <p class="error">{error}</p>}
          <div class="actions">
            <button class="action" onClick={sendSecret} disabled={busy || !canSend}>
              {busy ? 'Enviando…' : 'Enviar pulso y pasar pantalla'}
            </button>
            <button class="plain" onClick={onClose}>
              Salir
            </button>
          </div>
        </>
      )}
      {step === 'guess' && (
        <>
          <p>
            ¿Cuánto has sentido? Marca el nivel, de 0 a {agreedCap} %.
          </p>
          <div
            class="guess-pad"
            role="slider"
            tabIndex={0}
            aria-label="Estimación sobre la huella"
            aria-valuemin={0}
            aria-valuemax={agreedCap}
            aria-valuenow={guess ?? 0}
            aria-valuetext={guess === null ? 'Sin marcar' : `${guess} %`}
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const frac = 1 - clamp((e.clientY - r.top) / r.height);
              setGuess(Math.round(frac * agreedCap));
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!e.buttons) return;
              const r = e.currentTarget.getBoundingClientRect();
              const frac = 1 - clamp((e.clientY - r.top) / r.height);
              setGuess(Math.round(frac * agreedCap));
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault();
                setGuess((g) => Math.min(agreedCap, (g ?? 0) + 1));
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault();
                setGuess((g) => Math.max(0, (g ?? 0) - 1));
              }
            }}
          >
            <img
              class="guess-print"
              src={printURL()}
              alt=""
              style={{ opacity: 0.25 + (agreedCap > 0 ? ((guess ?? 0) / agreedCap) * 0.7 : 0) }}
            />
            {guess === null ? (
              <span class="guess-hint">Toca la huella</span>
            ) : (
              <div class="guess-marker" style={{ bottom: `${agreedCap > 0 ? (guess / agreedCap) * 100 : 0}%` }}>
                <span>
                  {guess} % · {levelWord(guess, agreedCap)}
                </span>
              </div>
            )}
          </div>
          <div class="actions">
            <button class="action" onClick={submitGuess} disabled={guess === null}>
              Comprobar
            </button>
            <button class="plain" onClick={onClose}>
              Salir
            </button>
          </div>
        </>
      )}
      {step === 'result' && score && (
        <>
          <p class="game-result" aria-live="polite">
            {score.label} · {score.points} puntos
          </p>
          <div class="consequence-box">
            <p>
              Enviado: <b>{score.target} %</b> · Tu estimación: <b>{score.guess} %</b> · Distancia:{' '}
              <b>{score.distance} puntos</b>.
            </p>
          </div>
          <div class="actions">
            <button class="action" onClick={reset}>
              Otra ronda
            </button>
            <button class="plain" onClick={onClose}>
              Salir
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
