import { useEffect, useRef, useState } from 'preact/hooks';
import { shareOf, stopAt, stopBeside, stopToward, type Stops } from '../control/stops';
import { Icon } from './icons';
import { t } from './language';

/** How long − and + are held before they go on by themselves, and how often they step from then on. */
const GRACE_MS = 400;
const REPEAT_MS = 65;
/** On a short phone the finger travels further than the knob, or one pixel would be two levels. */
const MIN_TRAVEL = 160;

/** − or +. One press is one step, and holding it keeps going until the finger lifts. */
export function Step({ up, label, disabled = false, onStep }: { up: boolean; label: string; disabled?: boolean; onStep: () => void }) {
  const step = useRef(onStep);
  step.current = onStep;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The press has already stepped by itself, so its click is not one more. */
  const ran = useRef(false);
  const stop = () => clearTimeout(timer.current);
  // A button that turns off never hears the finger lift.
  useEffect(() => stop, [disabled]);
  const run = () => {
    ran.current = true;
    timer.current = setTimeout(run, REPEAT_MS);
    step.current();
  };
  return (
    <button
      class="step"
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        ran.current = false;
        stop();
        if (e.button === 0) timer.current = setTimeout(run, GRACE_MS);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onBlur={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // The keyboard has no press before its click.
        if (e.detail === 0 || !ran.current) onStep();
      }}
    >
      <Icon name={up ? 'plus' : 'minus'} />
    </button>
  );
}

/** One number on a dial. */
export type Knob = {
  label: string;
  stops: Stops;
  value: number;
  text: string;
  /** What a screen reader says, when the text alone is not enough. */
  says?: string;
  onInput: (value: number) => void;
};

/**
 * A number at one side of the print, or the two ends of a range with the highest first. Dragging moves the nearest
 * knob from where it is, so touching the rail never makes a level jump. − and + move the last one used. With a `name`
 * it says its number too. Without one, the number is already somewhere else.
 */
export function Dial({ side, name, knobs, disabled = false }: { side: 'left' | 'right'; name?: string; knobs: readonly [Knob, Knob?]; disabled?: boolean }) {
  const all = knobs.filter((k) => k !== undefined);
  const [last, setUsed] = useState(0);
  const used = Math.min(last, all.length - 1);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; knob: number; from: number; y: number; length: number; moved: boolean } | null>(null);
  const shares = all.map((k) => shareOf(k.stops, k.value));
  const current = all[used]!;
  const beside = (up: boolean) => current.onInput(stopBeside(current.stops, current.value, up));
  const drop = (e: PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  return (
    <div class={'dial ' + side + (disabled ? ' off' : '')}>
      {name && (
        <small aria-hidden="true">
          {name} <b>{current.text}</b>
        </small>
      )}
      <Step up label={t(`Subir: ${current.label}`, `Raise: ${current.label}`)} disabled={disabled || current.value >= current.stops.at(-1)!} onStep={() => beside(true)} />
      <div
        class={'rail' + (all.length > 1 ? ' range' : '')}
        onPointerDown={(e) => {
          if (disabled || drag.current || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const { bottom, height } = track.current!.getBoundingClientRect();
          const at = (bottom - e.clientY) / height;
          const [high, low] = shares;
          // With both in the same place, the half that was touched says which.
          const knob = low === undefined || at >= (high! + low) / 2 ? 0 : 1;
          drag.current = { id: e.pointerId, knob, from: shares[knob]!, y: e.clientY, length: Math.max(MIN_TRAVEL, height), moved: false };
          setUsed(knob);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (disabled || d?.id !== e.pointerId) return;
          const { stops, value, onInput } = all[d.knob]!;
          // Sideways only, and a value between two stops stays where it is.
          d.moved ||= e.clientY !== d.y;
          const next = stopAt(stops, d.from + (d.y - e.clientY) / d.length);
          if (d.moved && next !== value) onInput(next);
        }}
        onPointerUp={drop}
        onPointerCancel={drop}
        onLostPointerCapture={drop}
      >
        <div class="track" ref={track} style={{ '--from': shares[1] ?? 0, '--to': shares[0] }}>
          {all.map(({ label, stops, value, text, says, onInput }, i) => (
            <span key={label} class={'knob' + (i === used ? ' used' : '')} style={{ '--at': shares[i] }}>
              <input
                type="range"
                min={stops[0]}
                max={stops.at(-1)}
                step="any"
                value={value}
                disabled={disabled}
                aria-label={label}
                aria-valuetext={says ?? text}
                aria-orientation="vertical"
                onFocus={() => setUsed(i)}
                onInput={(e) => onInput(stopToward(stops, value, Number(e.currentTarget.value)))}
              />
            </span>
          ))}
        </div>
      </div>
      <Step up={false} label={t(`Bajar: ${current.label}`, `Lower: ${current.label}`)} disabled={disabled || current.value <= current.stops[0]!} onStep={() => beside(false)} />
    </div>
  );
}
