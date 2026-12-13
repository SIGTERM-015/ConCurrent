import { useState } from 'preact/hooks';
import type { Device } from '../api/client';
import { levelWord } from '../control/gesture';
import { Icon } from '../ui/icons';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

type Game = 'ruleta' | 'adivina';

// Rehearsal only: games never send a command from this screen yet.
export function Juegos({ device }: { device: Device }) {
  const [open, setOpen] = useState<Game | null>(null);
  return (
    <section class="side" aria-labelledby="juegos-title">
      <div class="folio">Entre dos</div>
      <h1 id="juegos-title">Juegos</h1>
      <p class="intro">Ensaya una ronda con los niveles que acordasteis. Los ensayos no envían nada al dispositivo.</p>
      <div class="rows">
        <button class="row" onClick={() => setOpen('ruleta')}>
          <span class="token">
            <Icon name="wheel" />
          </span>
          <span class="text">
            <strong>Ruleta rusa</strong>
            <small>Una marca escondida en seis posiciones.</small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
        <button class="row" onClick={() => setOpen('adivina')}>
          <span class="token">
            <Icon name="wave" />
          </span>
          <span class="text">
            <strong>Adivina la intensidad</strong>
            <small>Lee la huella y estima su nivel.</small>
          </span>
          <span class="arrow" aria-hidden="true">
            ↗
          </span>
        </button>
      </div>
      {open === 'ruleta' && <Ruleta onClose={() => setOpen(null)} />}
      {open === 'adivina' && <Adivina cap={device.cap} start={device.start} onClose={() => setOpen(null)} />}
    </section>
  );
}

const spin = () => Math.floor(Math.random() * 6);

function Ruleta({ onClose }: { onClose: () => void }) {
  const [round, setRound] = useState({ pos: 0, mark: spin(), result: 'Primera posición', done: false });
  return (
    <Sheet title="Ruleta rusa" onClose={onClose}>
      <p>Seis posiciones, una lleva la marca. Girad por turnos.</p>
      <p class="game-result" aria-live="polite">
        {round.result}
      </p>
      <button
        class="action spaced"
        onClick={() => {
          if (round.done) return setRound({ pos: 0, mark: spin(), result: 'Primera posición', done: false });
          const hit = round.pos === round.mark;
          setRound({ ...round, pos: round.pos + 1, done: hit, result: `Posición ${round.pos + 1} · ${hit ? 'Ha salido la marca.' : 'Vacía.'}` });
        }}
      >
        {round.done ? 'Otra ronda' : 'Girar'}
      </button>
    </Sheet>
  );
}

function Adivina({ cap, start, onClose }: { cap: number; start: number; onClose: () => void }) {
  const [target] = useState(() => 1 + Math.floor(Math.random() * cap));
  const [guess, setGuess] = useState(start);
  const [revealed, setRevealed] = useState(false);
  return (
    <Sheet title="Adivina la intensidad" onClose={onClose}>
      <p>La presión de la tinta es la pista. ¿Qué nivel tiene esta huella?</p>
      <img class="guess-print" src={printURL()} alt={`Impresión de tinta, nivel ${levelWord(target, cap).toLowerCase()}`} style={{ opacity: target / (cap * 1.25) + 0.14 }} />
      <label class="formrow">
        <span>Tu estimación · {guess} %</span>
        <input type="range" min={0} max={cap} value={guess} disabled={revealed} onInput={(e) => setGuess(Number(e.currentTarget.value))} />
      </label>
      <p class="game-result" aria-live="polite">
        {revealed ? `Era ${target} %. Diferencia de ${Math.abs(target - guess)} puntos.` : ''}
      </p>
      <button class="action spaced" onClick={() => setRevealed(true)} disabled={revealed}>
        Revelar nivel
      </button>
    </Sheet>
  );
}
