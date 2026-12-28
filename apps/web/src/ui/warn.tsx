import { number } from './format';
import { Icon } from './icons';
import { t } from './language';

/** How often a vibration can go before a shock, in seconds. 0 is before every shock. */
const OFTEN = [0, 60, 300, 600, 1800, 3600];
const timeText = (seconds: number) =>
  seconds === 3600 ? t('hora', 'hour') : seconds === 60 ? t('minuto', 'minute') : seconds % 3600 === 0 ? `${seconds / 3600} h` : seconds % 60 === 0 ? `${seconds / 60} min` : `${number(seconds)} s`;
/** What a row says once it is chosen. It goes on from its name. */
export const oftenText = (seconds: number) => (seconds === 0 ? t('De cada descarga', 'Every shock') : t(`De la primera cada ${timeText(seconds)}`, `The first in any ${timeText(seconds)}`));
/** The same as a whole sentence, for the list to choose from. */
export const whenText = (seconds: number) =>
  seconds === 0 ? t('Antes de cada descarga', 'Before every shock') : t(`Antes de la primera descarga cada ${timeText(seconds)}`, `Before the first shock in any ${timeText(seconds)}`);

export const WARN = t('Vibrar antes', 'Vibrate before');
export const REQUIRED = t('Obligatorio', 'Required');

/**
 * When a vibration goes before a shock, in one row that opens the list of the phone. It always says what will happen
 * and, under its name, who wants it so. With nothing left to choose it only says it.
 */
export function WarnRow({
  class: look = 'formrow',
  title = WARN,
  note,
  value,
  least,
  says,
  none,
  must = false,
  disabled = false,
  onChange,
}: {
  class?: string;
  title?: string;
  /** Who wants it, or what it is for. */
  note?: string | false;
  /** Undefined and null are none. */
  value: number | null | undefined;
  /** What somebody else already asks for. Only what is more often than that can be chosen. */
  least?: number | null;
  /** At the end of the row. Empty when the note already says it. */
  says: string;
  /** Choosing nothing, in the list. */
  none: string;
  /** What is chosen here binds somebody else. */
  must?: boolean;
  disabled?: boolean;
  onChange: (value: number | null) => void;
}) {
  const counts = (seconds: number) => least == null || seconds < least;
  const own = value != null && counts(value) ? value : null;
  const seconds = [...new Set([...OFTEN.filter(counts), ...(own === null ? [] : [own])])].sort((a, b) => a - b);
  const options = seconds.map((s) => (
    <option key={s} value={s}>
      {whenText(s)}
    </option>
  ));
  const Row = seconds.length ? 'label' : 'div';
  return (
    <Row class={`${look} choice`}>
      <span class="text">
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      <span class="picked" aria-hidden={seconds.length > 0}>
        {says}
        {seconds.length > 0 && <Icon name="chevron" class="small" />}
      </span>
      {seconds.length > 0 && (
        <select value={own ?? ''} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))}>
          <option value="">{none}</option>
          {must ? <optgroup label={REQUIRED}>{options}</optgroup> : options}
        </select>
      )}
    </Row>
  );
}

/** The one of whoever sends, for their own shocks. `asked` is what the owner wants from them. */
export function OwnWarn({
  value,
  asked,
  owner,
  only,
  ...row
}: {
  class?: string;
  value: number | null;
  asked: number | undefined;
  /** The name of the owner. */
  owner: string | null | undefined;
  /** What it is for, when that is not on the screen. */
  only?: string | false;
  disabled?: boolean;
  onChange: (value: number | null) => void;
}) {
  const own = value !== null && (asked === undefined || value < asked);
  const theirs = asked !== undefined && !own && (owner ? t(`Lo exige ${owner}`, `${owner} requires it`) : REQUIRED);
  const now = own ? value : asked;
  return (
    <WarnRow
      {...row}
      value={value}
      least={asked}
      note={only || theirs}
      says={now === undefined ? t('No', 'Off') : oftenText(now)}
      none={asked === undefined ? t('No vibrar antes', 'Do not vibrate before') : owner ? t(`${whenText(asked)}, como exige ${owner}`, `${whenText(asked)}, as ${owner} requires`) : `${whenText(asked)} (${REQUIRED.toLowerCase()})`}
    />
  );
}
