// One of several values, in a list that looks the same in every browser.
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';
import { bring, Unfold } from './unfold';

export type Option<T> = { value: T; label: string };
type Value = string | number | null;
type Props<T extends Value> = {
  options: readonly Option<T>[];
  value: T;
  /** Said while `value` is none of the options. */
  placeholder?: string;
  /** What the button says, when that is not the option as it is in the list. */
  says?: string;
  disabled?: boolean;
  /** A form is not sent until one is chosen. */
  required?: boolean;
  onPick: (value: T) => void;
};

/** Typed letters go together while they come this close. */
const TYPING_MS = 600;
const PAGE = 8;
/** To compare with what is typed: without accents, and 9 finds 09. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}|^0(?=\d)/gu, '').toLowerCase();

/** The focus never leaves the button: the list only says which of its options the keyboard is on. */
export function Select<T extends Value>({ options, value, placeholder = '', says, disabled = false, required = false, onPick, ...name }: Props<T> & ({ label: string } | { labelledby: string })) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The option that the keyboard is on. Null while it is closed. */
  const [at, setAt] = useState<number | null>(null);
  const [byKey, setByKey] = useState(false);
  /** Whether it was already open. */
  const was = useRef(false);
  const typed = useRef({ text: '', at: 0 });
  const chosen = options.findIndex((one) => one.value === value);
  const open = at !== null && !disabled;
  const named = 'label' in name ? { 'aria-label': name.label } : { 'aria-labelledby': name.labelledby };
  useEffect(() => void (disabled && setAt(null)), [disabled]);
  useLayoutEffect(() => {
    if (!open) return;
    const box = list.current!;
    const one = box.children[at] as HTMLElement;
    // The one that is chosen is in the middle when it opens. From there it only moves what it has to.
    if (!was.current) box.scrollTop = one.offsetTop - (box.clientHeight - one.offsetHeight) / 2;
    else bring(box, one);
  }, [open, at]);
  useLayoutEffect(() => void (was.current = open));

  const go = (to: number, key = true) => {
    setByKey(key);
    setAt(Math.max(0, Math.min(options.length - 1, to)));
  };
  const take = (index: number) => {
    setAt(null);
    const { value: taken } = options[index]!;
    if (taken !== value) onPick(taken);
  };
  /** The next one that starts like what is being typed. The same letter again goes through those that start with it. */
  const find = (letter: string) => {
    const now = Date.now();
    const before = now - typed.current.at < TYPING_MS ? typed.current.text : '';
    const text = before + letter.toLowerCase();
    typed.current = { text, at: now };
    const again = [...text].every((one) => one === text[0]);
    const from = at ?? chosen;
    const turn = options.map((_, i) => (Math.max(0, from) + i + (again && from >= 0 ? 1 : 0)) % options.length);
    const starts = (what: string) => turn.find((i) => plain(options[i]!.label).startsWith(plain(what)));
    const found = starts(text) ?? (again ? starts(text[0]!) : undefined);
    if (found !== undefined || at === null) go(found ?? chosen);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.isComposing || (e.altKey && e.key.length === 1)) return;
    const last = options.length - 1;
    const letter = e.key.length === 1 && (e.key !== ' ' || (open && Date.now() - typed.current.at < TYPING_MS));
    // It takes what is lit, and with a mouse nothing is.
    if (e.key === 'Tab') return open ? (byKey ? take(at) : setAt(null)) : undefined;
    if (letter) find(e.key);
    else if (!open) {
      if (!['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End'].includes(e.key)) return;
      go(e.key === 'Home' ? 0 : e.key === 'End' ? last : chosen);
    } else if (e.key === 'Enter' || e.key === ' ' || (e.key === 'ArrowUp' && e.altKey)) take(at);
    else if (e.key === 'Escape') setAt(null);
    else {
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + PAGE, PageUp: at - PAGE, Home: 0, End: last }[e.key];
      if (to === undefined) return;
      go(to);
    }
    // Neither the page nor the sheet behind does anything with it.
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        class="picked"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-${at}` : undefined}
        aria-required={required || undefined}
        {...named}
        disabled={disabled}
        onKeyDown={onKeyDown}
        // Or else some browsers press it when the space goes up.
        onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
        onClick={(e) => {
          // Not every browser gives the focus to what is pressed.
          e.currentTarget.focus({ preventScroll: true });
          // A screen reader presses it without a pointer.
          go(chosen, e.detail === 0);
        }}
        onBlur={(e) => {
          // Not when it goes to the notice of a stop, over the list.
          if (!(e.relatedTarget instanceof Element && e.relatedTarget.closest('.unfold'))) setAt(null);
        }}
      >
        <span>{says ?? options[chosen]?.label ?? placeholder}</span>
        <Icon name="chevron" class="small" />
      </button>
      {required && (
        // What the form asks. Its answer is the list, not a notice of the browser.
        <input
          class="asks"
          required
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          value={chosen < 0 ? '' : 'x'}
          onInvalid={(e) => {
            e.preventDefault();
            const first = [...e.currentTarget.form!.elements].find((one) => one instanceof HTMLInputElement && !one.validity.valid);
            if (first !== e.currentTarget) return;
            button.current!.focus();
            go(chosen, false);
          }}
        />
      )}
      {open && (
        <Unfold from={button} onClose={() => setAt(null)} role="listbox" id={`${id}-list`} {...named} inner={list} onMouseDown={(e) => e.preventDefault()}>
          {options.map((one, i) => (
            <div key={one.value} id={`${id}-${i}`} role="option" class={'option' + (byKey && i === at ? ' at' : '')} aria-selected={i === chosen} onClick={() => take(i)}>
              {one.label}
            </div>
          ))}
        </Unfold>
      )}
    </>
  );
}

/** A row with its name and, at its end, what opens from anywhere on it. */
export function ChoiceRow({ class: look = 'formrow', id, title, note, children }: { class?: string | undefined; /** Of its name. */ id: string; title: string; note?: string | false | undefined; children: ComponentChildren }) {
  return (
    <div class={`${look} choice`}>
      <span class="text">
        <strong id={id}>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      {children}
    </div>
  );
}

export function SelectRow<T extends Value>({ class: look, title, ...select }: Props<T> & { class?: string; title: string }) {
  const id = useId();
  return (
    <ChoiceRow class={look} id={id} title={title}>
      <Select {...select} labelledby={id} />
    </ChoiceRow>
  );
}
