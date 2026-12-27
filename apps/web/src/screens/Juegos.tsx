import { useEffect, useState } from 'preact/hooks';
import { clamp } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState } from '../control/session';
import { draw, tapMs, type Touch } from '../control/touch';
import { CHAMBERS, fired, howClose, newRoulette, pull, type Game, type Guess } from '../games/logic';
import { percent, secondsText } from '../ui/format';
import { t } from '../ui/language';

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
        const left = CHAMBERS - round.pulled;
        if (state.holding) return [t('Te ha tocado', 'Hit'), t('Toca otra vez para parar.', 'Tap again to stop.')];
        if (fired(round)) return [t('Te ha tocado', 'Hit'), t('Toca para otra ronda.', 'Tap for another round.')];
        if (round.pulled > 0) return [t('Vacía', 'Empty'), left === 1 ? t('Solo queda una.', 'One left.') : t(`Quedan ${left}. Toca para probar otra.`, `${left} left. Tap to try another.`)];
        return [
          t('Toca para disparar', 'Tap to fire'),
          t(`Una de las seis envía ${percent(high)} durante ${secondsText(how.ms)}.`, `One of the six sends ${percent(high)} for ${secondsText(how.ms)}.`),
        ];
      }
      if (guess.step === 'told') {
        const [was, said] = [percent(guess.target), percent(guess.guess)];
        return [howClose(guess.target, guess.guess), t(`Era ${was}, has dicho ${said}. Toca para otra.`, `It was ${was}, you said ${said}. Tap for another.`)];
      }
      if (guess.step === 'ready') return [
          t('Toca para empezar', 'Tap to start'),
          t(`Envía un nivel secreto entre ${low} y ${percent(high)}. Adivina cuál.`, `Sends a secret level between ${low} and ${percent(high)}. Guess it.`),
        ];
      return state.holding
        ? [t('¿Cuánto es?', 'How much is it?'), t('Toca otra vez para parar.', 'Tap again to stop.')]
        : [t('¿Cuánto era?', 'How much was it?'), t('Márcalo en la huella. Más arriba, más fuerte.', 'Mark it on the print. Higher is stronger.')];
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
    <div class="stepper" role="group" aria-label={t('Tu respuesta', 'Your answer')}>
      <button class="step" aria-label={t('Menos', 'Less')} onClick={() => table.step(-1)}>
        −
      </button>
      <button class="step" aria-label={t('Más', 'More')} onClick={() => table.step(1)}>
        +
      </button>
      <button class="hold" disabled={table.marked === null} onClick={table.tell}>
        {table.marked === null ? t('Marca un nivel', 'Mark a level') : t(`Responder ${percent(table.marked)}`, `Answer ${percent(table.marked)}`)}
      </button>
    </div>
  );
}
