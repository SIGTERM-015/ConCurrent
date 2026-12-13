import { useEffect, useState } from 'preact/hooks';
import { defaultModeFor, type ApiClient, type Device, type Mode } from '../api/client';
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

type Game = 'ruleta' | 'adivina';

export function Juegos({ api, device, toast }: { api: ApiClient; device: Device; toast: (t: string) => void }) {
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
        {device.isOwner
          ? 'Rondas reales sobre tu dispositivo. Cada disparo pasa por el mismo enlace y se detiene con Parar.'
          : `Rondas reales sobre ${device.name.toLowerCase()} de ${device.ownerName}, siempre dentro de tu permiso y hasta ${device.cap} %.`}
      </p>
      {!allowed && (
        <div class="band" role="note">
          <div class="subtle-label">Permiso de juegos desactivado</div>
          <p>Tu permiso actual en este dispositivo no incluye juegos.</p>
          <div class="sub">Pide a {device.ownerName} que active «Participar en juegos» en Gente.</div>
        </div>
      )}
      {allowed && modes.length === 0 && (
        <div class="band" role="note">
          <div class="subtle-label">Sin modos activos</div>
          <p>Necesitas al menos un modo permitido (Vibración, Sonido o Electro) para jugar.</p>
        </div>
      )}
      <div class="rows">
        <button class="row" onClick={() => setOpen('ruleta')} disabled={!playable}>
          <span class="token">
            <Icon name="wheel" />
          </span>
          <span class="text">
            <strong>Ruleta rusa</strong>
            <small>Seis recámaras, una dispara el modo y nivel que elijas dentro de tu permiso.</small>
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
            <small>Tu pareja envía un nivel acordado y tú lo estimas sobre la huella.</small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </div>
      {open === 'ruleta' && playable && (
        <Ruleta api={api} device={device} modes={modes} toast={toast} onClose={() => setOpen(null)} />
      )}
      {open === 'adivina' && playable && (
        <Adivina api={api} device={device} modes={modes} toast={toast} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

const randomChamber = () => Math.floor(Math.random() * ROULETTE_CHAMBERS);

function Ruleta({
  api,
  device,
  modes,
  toast,
  onClose,
}: {
  api: ApiClient;
  device: Device;
  modes: Mode[];
  toast: (t: string) => void;
  onClose: () => void;
}) {
  const initialMode = defaultModeFor(device.grant, device.isOwner) ?? modes[0]!;
  const maxIntensity = device.isOwner ? 100 : device.grant.maxIntensity;
  const maxDurationSec = Math.max(1, Math.min(15, Math.floor(device.isOwner ? 15 : device.grant.maxDuration)));

  const [phase, setPhase] = useState<'brief' | 'play'>('brief');
  const [mode, setMode] = useState<Mode>(initialMode);
  const [electroConfirmed, setElectroConfirmed] = useState(false);
  const [intensity, setIntensity] = useState(() => boundIntensity(Math.min(device.start || 20, maxIntensity), device));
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
    } catch {
      setError('No se pudo enviar el comando. Revisa el enlace o tus permisos.');
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    await api.stop(device.id).catch(() => {});
    onClose();
  };

  return (
    <Sheet title="Ruleta rusa" onClose={onClose}>
      {phase === 'brief' ? (
        <>
          <div class="consequence-box">
            <div class="subtle-label">Antes de empezar</div>
            <p>
              <strong>Consecuencia exacta:</strong> 1 de cada 6 recámaras enviará{' '}
              <b>
                {modeLabel[mode]} al {intensity} % ({levelWord(intensity, maxIntensity)})
              </b>{' '}
              durante <b>{durationSec} s</b> a {device.isOwner ? 'tu dispositivo' : `${device.name.toLowerCase()} de ${device.ownerName}`}.
            </p>
            <p class="sub">Puedes salir en cualquier momento o pulsar Parar arriba.</p>
          </div>
          <label class="formrow">
            <span>Modo</span>
            <select
              value={mode}
              onChange={(e) => {
                const next = e.currentTarget.value as Mode;
                setMode(next);
                if (next !== 'shock') setElectroConfirmed(false);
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
              Entiendo la consecuencia, empezar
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
            <button class="plain" onClick={leave}>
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
  toast,
  onClose,
}: {
  api: ApiClient;
  device: Device;
  modes: Mode[];
  toast: (t: string) => void;
  onClose: () => void;
}) {
  const initialMode = defaultModeFor(device.grant, device.isOwner) ?? modes[0]!;
  const maxIntensity = device.isOwner ? 100 : device.grant.maxIntensity;

  const [step, setStep] = useState<'partner' | 'guess' | 'result'>('partner');
  const [mode, setMode] = useState<Mode>(initialMode);
  const [electroConfirmed, setElectroConfirmed] = useState(false);
  const [agreedCap, setAgreedCap] = useState(() => Math.min(maxIntensity, Math.max(20, device.start || 40)));
  const [partnerLevel, setPartnerLevel] = useState(() => Math.min(agreedCap, Math.max(10, Math.round(agreedCap / 2))));
  const [sentLevel, setSentLevel] = useState<number | null>(null);
  const [guess, setGuess] = useState(() => Math.round(agreedCap / 2));
  const [score, setScore] = useState<GuessScore | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const canSend = partnerLevel > 0 && partnerLevel <= agreedCap && (mode !== 'shock' || electroConfirmed);

  const sendSecret = async () => {
    if (busy || !canSend) return;
    setBusy(true);
    setError('');
    try {
      const { command } = await sendGuessPulse(api, device, {
        mode,
        level: partnerLevel,
        agreedCap,
        durationMs: DEFAULT_PULSE_MS,
      });
      const actual = command.mode === 'stop' ? 0 : command.intensity;
      setSentLevel(actual);
      setGuess(Math.round(agreedCap / 2));
      setStep('guess');
      toast('Pulso enviado. Turno de adivinar.');
    } catch {
      setError('No se pudo enviar el pulso acordado.');
    } finally {
      setBusy(false);
    }
  };

  const submitGuess = () => {
    if (sentLevel === null) return;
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
            Paso 1 (pareja): acuerden un tope para esta ronda y envía un pulso secreto sin pasar nunca de ese tope.
          </p>
          <label class="formrow">
            <span>Modo</span>
            <select
              value={mode}
              onChange={(e) => {
                const next = e.currentTarget.value as Mode;
                setMode(next);
                if (next !== 'shock') setElectroConfirmed(false);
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
              min={5}
              max={Math.max(5, maxIntensity)}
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
            Paso 2 (quien adivina): desliza o toca sobre la huella para marcar el nivel que sentiste (0 a {agreedCap} %).
          </p>
          <div
            class="guess-pad"
            role="slider"
            tabIndex={0}
            aria-label="Estimación sobre la huella"
            aria-valuemin={0}
            aria-valuemax={agreedCap}
            aria-valuenow={guess}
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
                setGuess((g) => Math.min(agreedCap, g + 1));
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault();
                setGuess((g) => Math.max(0, g - 1));
              }
            }}
          >
            <img
              class="guess-print"
              src={printURL()}
              alt=""
              style={{ opacity: 0.25 + (agreedCap > 0 ? (guess / agreedCap) * 0.7 : 0) }}
            />
            <div class="guess-marker" style={{ bottom: `${agreedCap > 0 ? (guess / agreedCap) * 100 : 0}%` }}>
              <span>{guess} %</span>
            </div>
          </div>
          <label class="formrow">
            <span>
              Tu estimación · {guess} % ({levelWord(guess, agreedCap)})
            </span>
            <input
              type="range"
              min={0}
              max={agreedCap}
              value={guess}
              onInput={(e) => setGuess(Number(e.currentTarget.value))}
            />
          </label>
          <div class="actions">
            <button class="action" onClick={submitGuess}>
              Confirmar estimación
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
