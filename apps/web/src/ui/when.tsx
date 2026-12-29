// A day and an hour of the day, in the way of the country of the person.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pad } from './format';
import { Icon } from './icons';
import { locale, t } from './language';
import { Select } from './select';
import { Opener, Unfold } from './unfold';

const numeric = new Intl.DateTimeFormat(locale, { hour: 'numeric' });
/** From 1 to 12, with what tells the morning from the evening. */
const HALVES = !!numeric.resolvedOptions().hour12;
const at = (hour: number) => new Date(2026, 0, 1, hour);
const partOf = (hour: number, type: 'hour' | 'dayPeriod') => numeric.formatToParts(at(hour)).find((part) => part.type === type)?.value ?? '';
const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: hour, label: HALVES ? numeric.format(at(hour)) : pad(hour) }));
/** The last one is how a day is said to its end. */
const MINUTES = [...Array.from({ length: 12 }, (_, i) => i * 5), 59];

/** Half past nine in the evening is `21:30`, or `9:30 PM` where they say it so. */
export function clockText(clock: string) {
  const [hour, minute] = clock.split(':') as [string, string];
  return HALVES ? `${partOf(Number(hour), 'hour')}:${minute} ${partOf(Number(hour), 'dayPeriod')}` : clock;
}

/** `value` is `21:30`, everywhere. */
export function TimePick({ label, value, onPick }: { label: string; value: string; onPick: (value: string) => void }) {
  const [hour, minute] = value.split(':').map(Number) as [number, number];
  const minutes = [...new Set([...MINUTES, minute])].sort((a, b) => a - b).map((m) => ({ value: m, label: pad(m) }));
  return (
    <span class="clock" role="group" aria-label={`${label}: ${clockText(value)}`}>
      <Select label={`${label}, ${t('hora', 'hour')}`} options={HOURS} value={hour} says={HALVES ? partOf(hour, 'hour') : pad(hour)} onPick={(next) => onPick(`${pad(next)}:${pad(minute)}`)} />
      <i aria-hidden="true">:</i>
      <Select label={`${label}, ${t('minutos', 'minutes')}`} options={minutes} value={minute} onPick={(next) => onPick(`${pad(hour)}:${pad(next)}`)} />
      {HALVES && <small aria-hidden="true">{partOf(hour, 'dayPeriod')}</small>}
    </span>
  );
}

const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long' });
const whole = new Intl.DateTimeFormat(locale, { dateStyle: 'full' });
const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
const shortYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });

type Weeks = Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
/** The day that a week starts with, from 0, which is Sunday. Not every browser knows it. */
const FIRST = (() => {
  const known: Weeks = new Intl.Locale(locale);
  const info = known.getWeekInfo?.() ?? known.weekInfo;
  return info ? info.firstDay % 7 : /-(US|CA|IN|ZA|PH|SG|HK)$/.test(locale) ? 0 : 1;
})();
const dayOf = (date: Date, by = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + by);
/** The same day of another month, or its last one when it has fewer. */
const monthOf = (date: Date, by: number) => {
  const last = new Date(date.getFullYear(), date.getMonth() + by + 1, 0);
  return last.getDate() < date.getDate() ? last : new Date(date.getFullYear(), date.getMonth() + by, date.getDate());
};

/** A day from today on, or none. */
export function DayPick({ labelledby, value, none, onPick }: { labelledby: string; value: Date | null; none: string; onPick: (day: Date | null) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const text = value ? (value.getFullYear() === new Date().getFullYear() ? short : shortYear).format(value) : none;
  const pick = (day: Date | null) => {
    setOpen(false);
    if (day?.getTime() !== (value ? dayOf(value).getTime() : undefined)) onPick(day);
  };
  return (
    <>
      <Opener button={button} labelledby={labelledby} text={text} open={open} onOpen={() => setOpen(true)} />
      {open && <Month from={button} labelledby={labelledby} value={value && dayOf(value)} none={none} onPick={pick} onClose={() => setOpen(false)} />}
    </>
  );
}

type MonthProps = { from: RefObject<HTMLElement | null>; labelledby: string; value: Date | null; none: string; onPick: (day: Date | null) => void; onClose: () => void };
function Month({ from, labelledby, value, none, onPick, onClose }: MonthProps) {
  const today = dayOf(new Date());
  /** The day that the keyboard is on, whose month is the one in sight. */
  const [on, setOn] = useState(value && value > today ? value : today);
  const days = useRef<HTMLTableSectionElement>(null);
  const byKey = useRef(true);
  useLayoutEffect(() => {
    if (byKey.current) days.current!.querySelector<HTMLElement>('[tabindex="0"]')!.focus({ preventScroll: true });
  }, [on]);
  const go = (to: Date, key: boolean) => {
    byKey.current = key;
    setOn(to < today ? today : to);
  };
  const first = new Date(on.getFullYear(), on.getMonth(), 1);
  const turn = (arrow: HTMLElement, by: number) => {
    // Not every browser gives the focus to what is pressed.
    arrow.focus();
    if (by > 0 || first > today) go(monthOf(on, by), false);
  };
  const start = dayOf(first, -((first.getDay() - FIRST + 7) % 7));
  // Always as many, so that nothing moves under the finger from one month to another.
  const weeks = Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => dayOf(start, week * 7 + day)));
  const onKeyDown = (e: KeyboardEvent) => {
    const since = (on.getDay() - FIRST + 7) % 7;
    const to = { ArrowLeft: dayOf(on, -1), ArrowRight: dayOf(on, 1), ArrowUp: dayOf(on, -7), ArrowDown: dayOf(on, 7), Home: dayOf(on, -since), End: dayOf(on, 6 - since), PageUp: monthOf(on, -1), PageDown: monthOf(on, 1) }[e.key];
    if (!to) return;
    e.preventDefault();
    go(to, true);
  };
  return (
    <Unfold from={from} whole onClose={onClose} role="dialog" aria-labelledby={labelledby} class="month">
      <button type="button" class="option" aria-pressed={!value} onClick={() => onPick(null)}>
        {none}
      </button>
      <div class="months">
        <button type="button" aria-label={t('Mes anterior', 'Previous month')} aria-disabled={first <= today} onClick={(e) => turn(e.currentTarget, -1)}>
          <Icon name="forward" />
        </button>
        <strong aria-live="polite">{month.format(on)}</strong>
        <button type="button" aria-label={t('Mes siguiente', 'Next month')} onClick={(e) => turn(e.currentTarget, 1)}>
          <Icon name="forward" />
        </button>
      </div>
      <table role="grid" aria-label={month.format(on)}>
        <thead>
          <tr>
            {weeks[0]!.map((day) => (
              <th key={day.getDay()} scope="col" abbr={weekdayLong.format(day)}>
                {weekday.format(day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={days} onKeyDown={onKeyDown}>
          {weeks.map((week) => (
            <tr key={week[0]!.getTime()}>
              {week.map((day) => {
                const time = day.getTime();
                return (
                  <td key={time} role="gridcell" aria-selected={time === value?.getTime()}>
                    <button
                      type="button"
                      class={day.getMonth() === on.getMonth() ? undefined : 'beyond'}
                      tabIndex={time === on.getTime() ? 0 : -1}
                      aria-label={whole.format(day)}
                      aria-current={time === today.getTime() ? 'date' : undefined}
                      disabled={day < today}
                      onClick={() => onPick(day)}
                    >
                      {day.getDate()}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Unfold>
  );
}
