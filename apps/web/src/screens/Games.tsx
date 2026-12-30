import { useEffect, useState } from 'preact/hooks';
import { clamp } from '../control/gesture';
import { PLAYING, type ControlSession, type ControlState } from '../control/session';
import { draw, tapMs, type Touch } from '../control/touch';
import { useStay } from '../control/version';
import { CHAMBERS, fired, howClose, newRoulette, pull, type Game, type Guess } from '../games/logic';
import { Step } from '../ui/dial';
import { percent } from '../ui/format';
import { t } from '../ui/language';

type Settings = { touch: Touch; game: Game; low: number; high: number; ms: number };

/** The game on the print: what it says, what it shows and what a touch does. */
export type Table = ReturnType<typeof useGame>;

/** Levels are of the device that leads. `shown` is how one is said. */
export function useGame(session: ControlSession, state: ControlState, how: Settings, shown: (level: number) => number) {
  const { touch, game, low, high } = how;
  const ms = tapMs(session.device, how.ms);
  const [round, setRound] = useState(newRoulette);
  const [guess, setGuess] = useState<Guess>({ step: 'ready' });
  useStay(round.pulled > 0 || guess.step !== 'ready');
  const clear = () => (setRound(newRoulette()), setGuess({ step: 'ready' }));
  useEffect(clear, [session, game, touch]);
  // What was refused was not felt, so there is nothing to guess.
  useEffect(() => {
    if (state.notice) clear();
  }, [state.notice]);

  const guessing = game === 'guess' && guess.step === 'guessing';
  const marked = guessing || (game === 'guess' && guess.step === 'told') ? guess.guess : null;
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
    /** The answer, as it is said. */
    answer: marked === null ? null : percent(shown(marked)),
    height: marked === null || high === low ? 0 : (marked - low) / (high - low),
    caption: ((): [string, string] => {
      if (game === 'roulette') {
        const left = CHAMBERS - round.pulled;
        if (state.holding || fired(round)) return [t('Te ha tocado', 'Hit'), ''];
        return round.pulled > 0 ? [t('Vacía', 'Empty'), left === 1 ? t('Queda una', 'One left') : t(`Quedan ${left}`, `${left} left`)] : ['', ''];
      }
      if (guess.step === 'told') return [howClose(guess.target, guess.guess), t(`Era ${percent(shown(guess.target))}, has dicho ${percent(shown(guess.guess))}`, `It was ${percent(shown(guess.target))}, you said ${percent(shown(guess.guess))}`)];
      if (guess.step === 'ready') return ['', ''];
      return state.holding ? [t('¿Cuánto es?', 'How much is it?'), ''] : [t('¿Cuánto era?', 'How much was it?'), t('Márcalo en la huella', 'Mark it on the print')];
    })(),
    /** What the big number is about, and the number. */
    levels: game === 'roulette' ? [high] : guess.step === 'told' ? [guess.target] : [low, high],
    reading:
      game === 'roulette' ? shown(high) : guess.step === 'ready' ? `${shown(low)}–${shown(high)}` : guess.step === 'told' ? shown(guess.target) : guess.guess === null ? '?' : shown(guess.guess),
    touch() {
      if (game === 'roulette') {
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
  if (game === 'guess') return marked === null ? null : <i class="guess" aria-hidden="true" style={{ bottom: `${height * 100}%` }} />;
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
      <Step up={false} label={t('Menos', 'Less')} onStep={() => table.step(-1)} />
      <Step up label={t('Más', 'More')} onStep={() => table.step(1)} />
      <button class="hold" disabled={table.answer === null} onClick={table.tell}>
        {table.answer === null ? t('Marca un nivel', 'Mark a level') : t(`Responder ${table.answer}`, `Answer ${table.answer}`)}
      </button>
    </div>
  );
}
