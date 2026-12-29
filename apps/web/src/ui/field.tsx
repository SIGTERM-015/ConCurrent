import type { ComponentChildren, Ref } from 'preact';

/** The name that somebody gives to something. */
export const NAMED = { required: true, pattern: '.*\\S.*', maxLength: 40 };

type Props = {
  /** Without one, `aria-label` or `aria-labelledby` says it. */
  label?: string;
  value: string;
  /** Without it, it is only to copy. */
  onInput?: (value: string) => void;
  /** What goes under it, out of its name. */
  children?: ComponentChildren;
  /** Beside a button, it takes the room that is left. */
  grow?: boolean;
  ref?: Ref<HTMLInputElement>;
  /** It is not seen while it is typed. */
  secret?: boolean;
  required?: boolean;
  disabled?: boolean;
  pattern?: string;
  maxLength?: number;
  placeholder?: string;
  inputMode?: 'url';
  autoComplete?: string;
  autoCapitalize?: 'none' | 'characters';
  spellcheck?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
};
/** One line to type, in ink. */
export function Field({ label, onInput, children, grow, secret, ...rest }: Props) {
  const line = {
    autoComplete: 'off',
    readOnly: !onInput,
    onFocus: (e: { currentTarget: HTMLInputElement }) => onInput || e.currentTarget.select(),
    onInput: (e: { currentTarget: HTMLInputElement }) => onInput?.(e.currentTarget.value),
    ...rest,
  };
  const input = secret ? <input type="password" class="ink-input" {...line} /> : <input class="ink-input" {...line} />;
  if (!label) return input;
  return (
    <div class={'ink-field' + (grow ? ' grow' : '')}>
      <label>
        <span>{label}</span>
        {input}
      </label>
      {children}
    </div>
  );
}
