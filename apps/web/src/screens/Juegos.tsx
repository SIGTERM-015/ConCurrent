import { useEffect, useState } from 'preact/hooks';
import { clamp } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState } from '../control/session';
import { draw, tapMs, type Touch } from '../control/touch';
import { CHAMBERS, fired, howClose, newRoulette, pull, type Game, type Guess } from '../games/logic';
import { secondsText } from '../ui/format';

type Settings = { touch: Touch; game: Game; low: number; high: number; ms: number };

/** The game on the print: what it says, what it shows and what a touch does. */
export type Table = ReturnType<typeof useGame>;

export function useGame(session: ControlSession, state: ControlState, how: Settings) {
  const { touch, game, low, high } = how;
  const ms = tapMs(session.device, how.ms);
  const [round, setRound] = useState(newRoulette);
  const [guess, setGuess] = useState<Guess>({ step: 'ready' });
  const clear = () => (setRound(newRoulette()), setGuess({ step: 'ready' }));
  useEffect(clear, [session, game, touch]);
  // What was refused was not felt, so there is nothing to guess.
  useEffect(() => {
    if (state.notice) clear();
  }, [state.notice]);

  const guessing = game === 'adivina' && guess.step === 'guessing';
  const marked = guessing || (game === 'adivina' && guess.step === 'told') ? guess.guess : null;
  /** From the bottom of the print to the top goes the whole range. */
  const mark = (share: number) => guess.step === 'guessing' && setGuess({ ...guess, guess: Math.round(low + (high - low) * clamp(share)) });

  return {
    game,
    round,
    /** The level is a secret until the guess is made. */
    secret: guessing,
    /** Waiting for the guess, now that it has been felt. */
    asking: guessing && !state.holding,
    marked,
    height: marked === null || high === low ? 0 : (marked - low) / (high - low),
    caption: ((): [string, string] => {
      if (game === 'ruleta') {
        if (state.holding) return ['¡Te ha tocado!', 'Toca otra vez para parar.'];
        if (fired(round)) return ['Te ha tocado', 'Toca para otra ronda.'];
        if (round.pulled > 0) return ['Vacía', round.pulled === CHAMBERS - 1 ? 'Solo queda una.' : `Quedan ${CHAMBERS - round.pulled}. Toca para probar otra.`];
        return ['Toca para disparar', `Una de las seis suelta ${high} % durante ${secondsText(how.ms)}.`];
      }
      if (guess.step === 'told') return [howClose(guess.target, guess.guess), `Era ${guess.target} %, has dicho ${guess.guess} %. Toca para otra.`];
      if (guess.step === 'ready') return ['Toca para empezar', `Envía un nivel secreto entre ${low} y ${high} %. Adivina cuál.`];
      return state.holding ? ['¿Cuánto es?', 'Toca otra vez para parar.'] : ['¿Cuánto era?', 'Márcalo en la huella. Más arriba, más fuerte.'];
    })(),
    reading: game === 'ruleta' ? String(high) : guess.step === 'ready' ? `${low}–${high}` : guess.step === 'told' ? String(guess.target) : (guess.guess ?? '?'),
    touch() {
      if (game === 'ruleta') {
        const next = pull(round);
        if (fired(next) ? session.play(PLAYING, () => high, ms) : session.ready()) setRound(next);
      } else if (!guessing) {
        const { level } = draw([low, high], ms);
        if (session.play(PLAYING, () => level, ms)) setGuess({ step: 'guessing', target: level, guess: null });
      }
    },
    mark,
    step: (delta: number) => guess.step === 'guessing' && setGuess({ ...guess, guess: clamp((guess.guess ?? Math.round((low + high) / 2)) + delta, low, high) }),
    tell: () => guess.step === 'guessing' && guess.guess !== null && setGuess({ ...guess, step: 'told', guess: guess.guess }),
  };
}

/** What lies over the print: the six chambers around it, or the mark of the guess. */
export function OnPrint({ table }: { table: Table }) {
  const { round, game, marked, height } = table;
  if (game === 'adivina') return marked === null ? null : <i class="guess" aria-hidden="true" style={{ bottom: `${height * 100}%` }} />;
  return (
    <span class="chambers" aria-hidden="true">
      {Array.from({ length: CHAMBERS }, (_, i) => {
        const turn = (i / CHAMBERS) * 2 * Math.PI;
        return (
          <i
            key={i}
            class={i >= round.pulled ? '' : i === round.live ? 'live' : 'empty'}
            style={{ left: `${50 + 56 * Math.sin(turn)}%`, top: `${50 - 52 * Math.cos(turn)}%` }}
          />
        );
      })}
    </span>
  );
}

export function Answer({ table }: { table: Table }) {
  return (
    <div class="stepper" role="group" aria-label="Tu respuesta">
      <button class="step" aria-label="Menos" onClick={() => table.step(-1)}>
        −
      </button>
      <button class="step" aria-label="Más" onClick={() => table.step(1)}>
        +
      </button>
      <button class="hold" disabled={table.marked === null} onClick={table.tell}>
        {table.marked === null ? 'Marca un nivel' : `Creo que ${table.marked} %`}
      </button>
    </div>
  );
}
