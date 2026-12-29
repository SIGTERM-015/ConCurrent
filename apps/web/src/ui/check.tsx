type Props = {
  name: string;
  note?: string | false | undefined;
  /** The note is something that is wrong. */
  trouble?: boolean;
  /** Only one of those with the same `one` can be on. */
  one?: string;
  class?: string;
  checked: boolean;
  required?: boolean;
  disabled?: boolean;
  onChange: (e: { currentTarget: HTMLInputElement }) => void;
};
/** A row to mark, from anywhere on it. */
export const CheckRow = ({ name, note, trouble, one, class: look = 'together', ...input }: Props) => (
  <label class={look}>
    <span>
      {look === 'together' ? <b>{name}</b> : name}
      {note && <small class={trouble ? 'trouble' : undefined}>{note}</small>}
    </span>
    {one ? <input {...input} type="radio" name={one} /> : <input {...input} type="checkbox" />}
  </label>
);
