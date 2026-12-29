import { MAX_WARN } from '@concurrent/core';
import type { RefObject } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Device } from '../api/client';
import { number } from './format';
import { t } from './language';
import { NumberField, whole } from './number';
import { ChoiceRow } from './select';
import { Opener, Unfold } from './unfold';

const timeText = (seconds: number) =>
  seconds === 3600 ? t('hora', 'hour') : seconds === 60 ? t('minuto', 'minute') : seconds % 3600 === 0 ? `${seconds / 3600} h` : seconds % 60 === 0 ? `${seconds / 60} min` : `${number(seconds)} s`;
/** What a row says. It goes on from its name, and 0 is before every shock. */
export const oftenText = (seconds: number) => (seconds === 0 ? t('Cada descarga', 'Every shock') : t(`Cada ${timeText(seconds)}`, `Every ${timeText(seconds)}`));
const FIRST = t('La primera cada', 'The first in any');

const WARN = t('Vibrar antes', 'Vibrate before');
export const REQUIRED = t('Obligatorio', 'Required');
const NO = t('No', 'Off');
export const OPTIONAL = t('Opcional', 'Optional');
const IN_ACCOUNT = t('Como en tu cuenta', 'As in your account');

/** What the owner already wants from everyone, and where they said so. */
export type Rule = { every: number; from: string };
/** The one that all of these devices have, if they do. */
export function ruleOf(devices: readonly Pick<Device, 'name' | 'warn' | 'ownWarn'>[]): Rule | null {
  const rules = devices.flatMap(({ warn }) => (warn === null ? [] : [warn]));
  if (!rules.length || rules.length < devices.length) return null;
  const from = devices.every((d) => !d.ownWarn) ? IN_ACCOUNT : devices.length === 1 ? t(`Como en ${devices[0]!.name}`, `As on ${devices[0]!.name}`) : t('Como en tus aparatos', 'As on your devices');
  return { every: Math.max(...rules), from };
}

/**
 * When a vibration goes before a shock, in one row that opens how often. It always says what will happen and, under its name, who
 * wants it so. With nothing left to choose it only says it.
 */
export function WarnRow({
  class: look = 'formrow',
  title = WARN,
  note,
  value,
  least,
  says,
  none,
  follow,
  must = false,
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
  /** At the end of the row. */
  says: string;
  /** Choosing nothing, in the list. */
  none: string;
  /** Having none of its own, for what can also choose nothing. `on` is whether it is so now. */
  follow?: { on: boolean; text: string; use: () => void };
  /** What is chosen here binds somebody else. */
  must?: boolean;
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const own = value != null && (least == null || value < least) ? value : null;
  return (
    <ChoiceRow class={look} id={id} title={title} note={note}>
      {least === 0 ? (
        <span class="picked">{says}</span>
      ) : (
        <Opener button={button} labelledby={id} text={says} open={open} onOpen={() => setOpen(true)} />
      )}
      {open && least !== 0 && (
        <HowOften from={button} labelledby={id} own={own} most={Math.min(MAX_WARN, (least ?? Infinity) - 1)} none={none} follow={follow} group={must ? REQUIRED : title} onChange={onChange} onClose={() => setOpen(false)} />
      )}
    </ChoiceRow>
  );
}

type Unit = 1 | 60 | 3600;
const UNITS: Record<Unit, { short: string; name: string }> = { 1: { short: 's', name: t('Segundos', 'Seconds') }, 60: { short: 'min', name: t('Minutos', 'Minutes') }, 3600: { short: 'h', name: t('Horas', 'Hours') } };
const unitOf = (seconds: number): Unit => (seconds % 3600 === 0 ? 3600 : seconds % 60 === 0 ? 60 : 1);
type Choice = 'follow' | 'none' | 'every' | 'first';

/**
 * None, every shock, or the first one in as long as they write. What is written is saved when it closes, and Escape gives it up.
 * Something stored in seconds is said in seconds, and stays so until somebody changes it.
 */
function HowOften({
  from,
  labelledby,
  own,
  most,
  none,
  follow,
  group,
  onChange,
  onClose,
}: {
  from: RefObject<HTMLElement | null>;
  labelledby: string;
  own: number | null;
  /** In seconds. */
  most: number;
  none: string;
  follow: { on: boolean; text: string; use: () => void } | undefined;
  group: string;
  onChange: (value: number | null) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const now: Choice = follow?.on ? 'follow' : own === null ? 'none' : own === 0 ? 'every' : 'first';
  const stored = own ? unitOf(own) : 60;
  const top = (unit: Unit) => Math.floor(most / unit);
  const [chosen, setChosen] = useState(now);
  const [unit, setUnit] = useState(stored);
  const [text, setText] = useState(String(own ? own / stored : Math.min(10, top(60))));
  /** The last number that was one, for when what is written is not. */
  const good = useRef(Number(text));
  /** The number or its unit, by hand. */
  const [edited, setEdited] = useState(false);
  const units = ([1, 60, 3600] as const).filter((one) => (one === 1 ? stored === 1 : top(one) > 0));
  /** What was stored stays as it is, however low. */
  const bounded = (n: number, unit: Unit) => (n * unit === own ? n : Math.min(top(unit), Math.max(unit === 1 ? 60 : 1, n)));
  const seconds = bounded(good.current, unit) * unit;

  useLayoutEffect(() => list.current!.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!.focus({ preventScroll: true }), []);
  const save = (what: Choice) => {
    const next = what === 'none' ? null : what === 'every' ? 0 : seconds;
    if (what === 'follow') {
      if (now !== 'follow') follow!.use();
    } else if (now === 'follow' || next !== own) onChange(next);
    onClose();
  };
  const edit = (change: () => void) => {
    change();
    setChosen('first');
    setEdited(true);
  };
  const row = (what: Choice, says: string, name?: string) => (
    <button type="button" class="option" role="radio" aria-checked={chosen === what} aria-label={name} tabIndex={chosen === what ? 0 : -1} onClick={() => save(what)}>
      {says}
    </button>
  );
  return (
    <Unfold
      from={from}
      inner={list}
      role="dialog"
      aria-labelledby={labelledby}
      onClose={(how) => (edited && how !== 'escape' ? save('first') : onClose())}
      onKeyDown={(e) => {
        const all = [...list.current!.querySelectorAll<HTMLElement>('[role="radio"]')];
        const at = all.findIndex((one) => one.parentElement!.contains(document.activeElement) && (one === document.activeElement || one.parentElement!.matches('.first')));
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, ...(e.target instanceof HTMLInputElement ? {} : { Home: 0, End: all.length - 1 }) }[e.key];
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) save('first');
        else if (to !== undefined) all[Math.max(0, Math.min(all.length - 1, to))]!.focus();
        else return;
        e.preventDefault();
      }}
    >
      <div role="radiogroup" aria-label={group}>
        {follow && row('follow', follow.text)}
        {row('none', none)}
        {row('every', oftenText(0))}
        {units.length > 0 && (
          <div class="first">
            {row('first', FIRST, `${FIRST} ${timeText(seconds)}`)}
            <span class="time">
              <NumberField
                label={UNITS[unit].name}
                value={text}
                min={1}
                max={top(unit)}
                onInput={(next) =>
                  edit(() => {
                    good.current = whole(next, 0, Infinity) ?? good.current;
                    setText(next);
                  })
                }
                onDone={() => setText(String(seconds / unit))}
              />
              {units.length === 1 ? (
                <span>{UNITS[unit].short}</span>
              ) : (
                units.map((one) => (
                  <button
                    key={one}
                    type="button"
                    aria-pressed={one === unit}
                    aria-label={`${UNITS[one].short}, ${UNITS[one].name.toLowerCase()}`}
                    onClick={(e) =>
                      edit(() => {
                        // Not every browser gives the focus to what is pressed, and Escape goes to what has it.
                        e.currentTarget.focus();
                        good.current = bounded(good.current, one);
                        setText(String(good.current));
                        setUnit(one);
                      })
                    }
                  >
                    {UNITS[one].short}
                  </button>
                ))
              )}
            </span>
          </div>
        )}
      </div>
    </Unfold>
  );
}

const FOR_ALL = t('Vibrar antes de Electro', 'Vibrate before Shock');
const ruleText = (warn: number | null) => (warn === null ? OPTIONAL : oftenText(warn));
/** Where it comes from, and what it is there. For the list to choose from. */
export const fromText = (from: string, warn: number | null) => `${from}: ${ruleText(warn).toLowerCase()}`;
/** The one of the owner for everyone else: on all of their devices or, with `general`, on one that may have its own or follow that. */
export function EveryoneWarn({ value, general, onChange }: { value: number | null; general?: { value: number | null; on: boolean; use: () => void }; onChange: (value: number | null) => void }) {
  const follow = general && { on: general.on, text: fromText(IN_ACCOUNT, general.value), use: general.use };
  return (
    <WarnRow
      class="row"
      title={FOR_ALL}
      note={follow?.on && IN_ACCOUNT}
      value={value}
      says={ruleText(value)}
      none={OPTIONAL}
      {...(follow && { follow })}
      must
      onChange={onChange}
    />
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
      says={now === undefined ? NO : oftenText(now)}
      none={asked === undefined ? NO : owner ? t(`${oftenText(asked)}, como exige ${owner}`, `${oftenText(asked)}, as ${owner} requires`) : `${oftenText(asked)} (${REQUIRED.toLowerCase()})`}
    />
  );
}
