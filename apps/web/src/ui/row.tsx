// One line of a list: what it is, what is out of the ordinary there, and what it opens.
import type { ComponentChildren, Ref } from 'preact';
import { Icon } from './icons';

type Props = {
  title: ComponentChildren;
  /** Never what it is for. */
  note?: ComponentChildren;
  /** A symbol before the name. */
  lead?: ComponentChildren;
  /** The same for all the rows of a list. */
  end?: ComponentChildren;
  /** A switch or a button beside what opens. With false there is none on this one, but others of its list have it. */
  control?: ComponentChildren;
  /** It does not count now. */
  off?: boolean;
  /** The address that it opens, or what a tap does. With neither it only says something. */
  to?: string | undefined;
  onTap?: () => void;
  /** The tap leads to another screen or step. An address always does. */
  opens?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement> | undefined;
};
export function Row({ title, note, lead, end, control, off, to, onTap, opens = to !== undefined, disabled, ref }: Props) {
  const inside = (
    <>
      {lead}
      <span class="text">
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      {end}
      {opens && control === undefined && <Icon name="forward" class="arrow" />}
    </>
  );
  const acts = to !== undefined || onTap !== undefined;
  const alone = acts && control === undefined;
  const look = alone ? 'row' + (off ? ' off' : '') : 'opens';
  const whole = !acts ? (
    inside
  ) : to !== undefined ? (
    <a class={look} href={to}>
      {inside}
    </a>
  ) : (
    <button class={look} ref={ref} disabled={disabled} onClick={onTap}>
      {inside}
    </button>
  );
  if (alone) return whole;
  return (
    <div class={'row' + (off ? ' off' : '')}>
      {whole}
      {control}
    </div>
  );
}
