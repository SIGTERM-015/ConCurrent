import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from './language';

/** The whole number that is written, or null when it is none or it is too low or too high. */
export function whole(text: string, min: number, max: number) {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
  return n >= min && n <= max ? n : null;
}

/** A whole number to type, as it is written while they type. A form that has it is not sent until it is right. */
export function NumberField({ value, min, max, required = false, label, onInput, onDone }: { value: string; min: number; max: number; required?: boolean; /** When no label has it. */ label?: string; onInput: (value: string) => void; /** They went on to something else. */ onDone?: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current!.setCustomValidity(value === '' || whole(value, min, max) !== null ? '' : t(`Del ${min} al ${max}`, `From ${min} to ${max}`));
  }, [value, min, max]);
  return <input ref={field} class="num" inputMode="numeric" autoComplete="off" required={required} aria-label={label} value={value} onInput={(e) => onInput(e.currentTarget.value)} onBlur={onDone} />;
}
