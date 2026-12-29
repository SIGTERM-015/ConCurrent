// What somebody may do with a device: how it is said, how it is changed, and the screen that changes it.
import { endOf, GrantSchema, isOver, MODES, type Grant, type InvitationPreview } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { allowedModes, type Device, type Mode } from '../api/client';
import { dayNames, listText, modeLabel, number, pad, PAUSED, percent, untilText, untilTime } from '../ui/format';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { goUp, useHere } from '../ui/leave';
import { May } from '../ui/modes';
import { Failure } from '../ui/notice';
import { useSaving } from '../ui/saving';
import { type Back, Under } from '../ui/screen';
import { ChoiceRow, Select, SelectRow } from '../ui/select';
import { ConfirmSheet } from '../ui/sheet';
import { Toggle } from '../ui/switch';
import { fromText, oftenText, OPTIONAL, REQUIRED, WarnRow, type Rule } from '../ui/warn';
import { clockText, DayPick, TimePick } from '../ui/when';
import { toLocal, toUtc, type Window } from '../ui/zone';

/** Where a new permission starts: they can look, and nothing else. */
export const NO_ACCESS: Grant = {
  view: true,
  vibrate: false,
  sound: false,
  shock: false,
  maxIntensity: 20,
  maxDuration: 10,
  cooldown: 0,
  games: false,
  webhooks: false,
};

/** Everything, always. When it ends, whether it is paused and what goes before a shock are other questions. */
const FULL: Grant = {
  view: true,
  vibrate: true,
  sound: true,
  shock: true,
  maxIntensity: 100,
  maxDuration: null,
  cooldown: 0,
  games: true,
  webhooks: false,
};
/** What an integration did not ask for stays off, even without limits. */
const fullFor = (asked: readonly Mode[]): Grant => ({ ...FULL, games: false, vibrate: asked.includes('vibrate'), sound: asked.includes('sound'), shock: asked.includes('shock') });
const isFull = ({ webhooks: _, expiresAt: __, paused: ___, warn: ____, schedule, ...grant }: Grant, full = FULL) =>
  !schedule && (Object.keys(grant) as (keyof typeof grant)[]).every((key) => grant[key] === full[key]);

const EXPIRES = t('Caduca', 'Expires');
export const GENERAL = t('Generales', 'General');
export const GENERAL_TITLE = t('Permisos generales', 'General permissions');
export const BAD_SCHEDULE = t('En el horario, el inicio y el fin no pueden ser iguales.', 'In the schedule, start and end cannot be the same.');
export const SAVED = t('Permiso guardado', 'Permission saved');
const FOLLOW = t('Usar los generales', 'Use the general ones');

export function summary({ grant }: { grant: Grant | null }): string {
  if (!grant) return t('Sin permiso', 'No permission');
  if (isOver(grant)) return t('Permiso caducado', 'Permission expired');
  if (grant.paused) return PAUSED;
  if (isFull(grant)) return t('Todo, sin límites', 'Everything, no limits');
  const modes = allowedModes({ grant, owner: false }).map((mode) => modeLabel[mode].toLowerCase());
  if (!modes.length) return grant.view ? t('Solo mirar', 'View only') : t('Nada', 'Nothing');
  const list = listText(modes);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}, ${t('hasta', 'up to')} ${percent(grant.maxIntensity)}`;
}
/** The same, and when it is held back also what it allows once it is not. `follows` is one that is the general one. */
export function heldText(grant: Grant, follows = false) {
  const says = follows && !isOver(grant) ? GENERAL : summary({ grant: { ...grant, paused: undefined } });
  return grant.paused ? `${PAUSED} · ${says}` : says;
}
/** What an invitation offers, a line for the devices with the general permission and one for each of the others. */
export function offers({ devices, grant, own }: Pick<InvitationPreview, 'devices' | 'grant' | 'own'>) {
  const general = [...devices];
  // Two may have the same name, and each one of these is about one of them.
  for (const { device } of own) general.splice(general.indexOf(device), 1);
  return [...(general.length ? [{ names: general, grant }] : []), ...own.map(({ device, grant }) => ({ names: [device], grant }))].map(
    ({ names, grant }) => `${listText(names)}. ${summary({ grant })}.`,
  );
}

const NAMES = 3;
/** Some of the devices of an owner, by name. `All` is all that there are now. */
export function devicesText(some: readonly Device[], all: readonly Device[]) {
  if (all.length > 1 && some.length === all.length) return t('Todos', 'All');
  const names = some.map((d) => d.name);
  const rest = names.length - NAMES + 1;
  return listText(names.length > NAMES ? [...names.slice(0, NAMES - 1), t(`${rest} más`, `${rest} more`)] : names);
}

/** The same permission, whatever the order it was written in. */
export const samePermission = (a: Grant | null, b: Grant | null) => {
  const [one, other] = [a, b].map((grant) => grant && JSON.stringify(Object.entries(grant).filter(([, value]) => value !== undefined).sort(([x], [y]) => (x < y ? -1 : 1))));
  return one === other;
};

/** The fields of `next` that `now` does not have like that. One that went away is there, as undefined. */
function touchedIn(next: Grant, now: Grant): Partial<Grant> {
  const keys = [...new Set([...Object.keys(next), ...Object.keys(now)])] as (keyof Grant)[];
  return Object.fromEntries(keys.filter((key) => JSON.stringify(next[key]) !== JSON.stringify(now[key])).map((key) => [key, next[key]]));
}
/** What somebody is changing in a permission. Only what they touched is theirs: the rest is whatever it is by the time that it is saved. */
export function useDraft(now: Grant | null) {
  const [touched, setTouched] = useState<Partial<Grant>>({});
  const over = (base: Grant | null): Grant => ({ ...(base ?? NO_ACCESS), ...touched });
  return { draft: over(now), over, change: (next: Grant) => setTouched(touchedIn(next, now ?? NO_ACCESS)) };
}

/** How high a mode may go. */
const reach = (grant: Grant, mode: Mode) => (grant[mode] ? grant.maxIntensity : 0);
/** Whether `next` lets somebody do something that `now` does not. In doubt, it does. */
export function allowsMore(next: Grant, now: Grant): boolean {
  if (next.view && !now.view) return true;
  if (!MODES.some((mode) => reach(next, mode) > 0)) return false;
  return (
    (!!now.paused && !next.paused) ||
    MODES.some((mode) => reach(next, mode) > reach(now, mode)) ||
    (next.maxDuration ?? Infinity) > (now.maxDuration ?? Infinity) ||
    next.cooldown < now.cooldown ||
    (next.games && !now.games) ||
    endOf(next) > endOf(now) ||
    (now.schedule !== undefined && JSON.stringify(next.schedule) !== JSON.stringify(now.schedule)) ||
    (next.shock && now.warn !== undefined && (next.warn === undefined || next.warn > now.warn))
  );
}

export const mayUse = (who: string) => t(`${who} puede usarlo`, `${who} can use it`);

export function Expiry({ grant, onChange }: { grant: Grant; onChange: (g: Grant) => void }) {
  const id = useId();
  const at = grant.expiresAt ? new Date(grant.expiresAt) : null;
  /** A day is said to its end, until they choose an hour. */
  const set = (day: Date | null, clock = at ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : '23:59') => {
    const [hour, minute] = clock.split(':').map(Number) as [number, number];
    onChange({ ...grant, expiresAt: day ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).toISOString() : undefined });
  };
  return (
    <ChoiceRow class="formrow when" id={id} title={EXPIRES}>
      <DayPick labelledby={id} value={at} none={t('Nunca', 'Never')} onPick={set} />
      {at && <TimePick label={EXPIRES} value={`${pad(at.getHours())}:${pad(at.getMinutes())}`} onPick={(clock) => set(at, clock)} />}
    </ChoiceRow>
  );
}

const DAYS = dayNames.map((label, value) => ({ value, label }));
const SECONDS = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300, 600, 1800];
const timeText = (s: number) => (s === 0 || s % 60 ? `${number(s)} s` : `${s / 60} min`);

/** Everything that is set behind `More settings`, so that nobody has to open it to know. `rule` is the vibration before a shock that counts. */
function behindText(grant: Grant, rule: number | null, full: boolean) {
  const windows = (grant.schedule ?? []).map(toLocal);
  const [first] = windows;
  return [
    grant.shock && rule !== null && t('Vibra antes', 'Vibrates before'),
    grant.maxDuration !== null && t(`${timeText(grant.maxDuration)} seguidos`, `${timeText(grant.maxDuration)} at a time`),
    grant.cooldown > 0 && t(`Espera de ${timeText(grant.cooldown)}`, `${timeText(grant.cooldown)} wait`),
    !grant.view && t('Sin ver el estado', 'Status hidden'),
    !full && grant.games && t('Juegos', 'Games'),
    grant.expiresAt && (isOver(grant) ? t('Caducado', 'Expired') : untilText(grant.expiresAt)),
    first && (windows.length > 1 ? t(`${windows.length} horarios`, `${windows.length} schedules`) : `${dayNames[first.day]} ${clockText(first.start)}–${clockText(first.end)}`),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function GrantFields({
  grant,
  onChange,
  webhook = false,
  asked,
  everyone = null,
  children,
}: {
  grant: Grant;
  onChange: (g: Grant) => void;
  webhook?: boolean;
  /** The modes an integration asked for. The rest are not offered. */
  asked?: readonly Mode[];
  /** The vibration before a shock that the owner already wants from everyone. */
  everyone?: Rule | null;
  /** What else goes behind `More settings`. */
  children?: ComponentChildren;
}) {
  const check = (key: 'view' | 'vibrate' | 'sound' | 'shock' | 'games' | 'webhooks', label: string) => (
    <label class={'formrow' + (key === 'shock' ? ' hot' : '')} key={key}>
      {(key === 'vibrate' || key === 'sound' || key === 'shock') && <Icon name={key} />}
      <span class="grow">{label}</span>
      <Toggle on={grant[key]} onTurn={(on) => onChange({ ...grant, [key]: on })} />
    </label>
  );
  /** `none` is what the end of the list that means "no limit" says and stores. */
  const seconds = (key: 'maxDuration' | 'cooldown', label: string, none: { text: string; value: number | null }) => (
    <SelectRow
      title={label}
      options={[
        { value: none.value, label: none.text },
        ...[...new Set([...SECONDS, ...(grant[key] === none.value ? [] : [grant[key]!])])].sort((a, b) => a - b).map((s) => ({ value: s, label: s === 0 ? t('Nada', 'None') : timeText(s) })),
      ]}
      value={grant[key]}
      onPick={(value) => onChange({ ...grant, [key]: value })}
    />
  );
  /** What everyone has to do counts, unless this one has to do it more often. */
  const own = grant.warn !== undefined && (everyone === null || grant.warn < everyone.every) ? grant.warn : null;
  const rule = own ?? everyone?.every ?? null;
  const warn = grant.shock && (
    <WarnRow
      note={own !== null ? REQUIRED : everyone?.from}
      value={grant.warn}
      least={everyone?.every ?? null}
      says={rule === null ? OPTIONAL : oftenText(rule)}
      none={everyone === null ? OPTIONAL : fromText(everyone.from, everyone.every)}
      must
      onChange={(every) => onChange({ ...grant, warn: every ?? undefined })}
    />
  );
  const all = asked ? fullFor(asked) : FULL;
  const [full, setFull] = useState(() => isFull(grant, all));
  // Somebody else put a limit to it meanwhile.
  useEffect(() => void (full && !isFull(grant, all) && setFull(false)));
  /** What was chosen by hand, to come back to it. */
  const custom = useRef(grant);
  const windows = (grant.schedule ?? []).map(toLocal);
  const setWindows = (next: Window[]) => onChange({ ...grant, schedule: next.length ? next.map(toUtc) : undefined });
  const change = (i: number, patch: Partial<Window>) => setWindows(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  const behind = behindText(grant, rule, full);
  return (
    <div class="grant-editor">
      <label class="formrow">
        <span class="grow">{t('Sin límites', 'No limits')}</span>
        <Toggle
          on={full}
          onTurn={(on) => {
            if (on) custom.current = grant;
            setFull(on);
            const { expiresAt, paused, warn } = grant;
            onChange(on ? { ...all, webhooks: webhook, expiresAt, paused, warn } : { ...custom.current, expiresAt, paused, warn });
          }}
        />
      </label>
      {!full && (
        <>
          <div role="group" aria-label={t('Qué puede usar', 'What they can use')}>
            {(asked ?? MODES).map((mode) => check(mode, modeLabel[mode]))}
          </div>
          <label class="formrow">
            <span>{t('Máximo', 'Max')}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={grant.maxIntensity}
              aria-valuetext={percent(grant.maxIntensity)}
              style={{ '--share': `${grant.maxIntensity}%` }}
              onInput={(e) => onChange({ ...grant, maxIntensity: Number(e.currentTarget.value) })}
            />
            <b class="level">{percent(grant.maxIntensity)}</b>
          </label>
        </>
      )}
      <details class="behind">
        <summary>
          <span class="text">
            {t('Más ajustes', 'More settings')}
            {behind && <small>{behind}</small>}
          </span>
        </summary>
        {warn}
        {!full && (
          <>
            {seconds('maxDuration', t('Tiempo máximo seguido', 'Max continuous time'), { text: t('Sin límite', 'No limit'), value: null })}
            {seconds('cooldown', t('Espera entre usos', 'Wait between uses'), { text: t('Sin espera', 'No wait'), value: 0 })}
            {check('view', t('Ver el estado', 'See its status'))}
            {!asked && check('games', t('Juegos', 'Games'))}
            {webhook && check('webhooks', 'Webhooks')}
          </>
        )}
        {children}
        {!full && (
          <>
            <div class="between spaced">
              <span>{t('Horario, en tu hora', 'Schedule, in your time')}</span>
              <button type="button" class="plain" onClick={() => setWindows([...windows, { day: 5, start: '20:00', end: '23:00' }])}>
                {t('+ Horario', '+ Hours')}
              </button>
            </div>
            {windows.length === 0 && <p class="sub">{t('A cualquier hora', 'At any time')}</p>}
            {windows.map((w, i) => (
              <div class="window-row" key={i}>
                <Select label={t(`Día del horario ${i + 1}`, `Day of hours ${i + 1}`)} options={DAYS} value={w.day} onPick={(day) => change(i, { day })} />
                <span class="hours">
                  <TimePick label={t(`Inicio del horario ${i + 1}`, `Start of hours ${i + 1}`)} value={w.start} onPick={(start) => change(i, { start })} />
                  <span>{t('a', 'to')}</span>
                  <TimePick label={t(`Fin del horario ${i + 1}`, `End of hours ${i + 1}`)} value={w.end} onPick={(end) => change(i, { end })} />
                </span>
                <button type="button" class="plain" aria-label={t(`Quitar el horario ${i + 1}`, `Remove hours ${i + 1}`)} onClick={() => setWindows(windows.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
          </>
        )}
      </details>
    </div>
  );
}

/** Something that changes with a general permission, as it is now and as it would be. */
export type Change = { name: string; now: Grant; next: Grant };
/** Which ones change, by name, and to what. Those that end up the same go together. */
function changesText(changes: readonly Change[]) {
  const groups = new Map<string, string[]>();
  for (const { name, now, next } of changes) {
    const ends = next.expiresAt === now.expiresAt ? '' : next.expiresAt ? `, ${t('hasta', 'until')} ${untilTime(next.expiresAt)}` : `, ${t('no caduca', 'never expires')}`;
    const says = heldText(next) + ends;
    groups.set(says, [...(groups.get(says) ?? []), name]);
  }
  return [...groups].map(([says, names]) => `${listText(names)}: ${says}.`).join(' ');
}
/** One permission as it is now, what changes with it and how it is written. */
export type Level = {
  /** Null when there is nothing yet. */
  now: Grant | null;
  /** For a general one, the devices that change with it. */
  changes?: (next: Grant) => Change[];
  save: (grant: Grant) => Promise<void>;
  /** For a device, the general one and how to make it follow that. */
  general?: { grant: Grant; use: () => Promise<void> } | null | undefined;
};
type EditorProps = {
  back: Back;
  /** Which of the two levels this is: the name of the device, or `General permissions`. */
  title: string;
  level: Level;
  /** Reads it again, right before it is written. Somebody else may have changed it since. */
  fresh?: () => Promise<Level>;
  /** It is a device without a permission of its own. */
  follows?: boolean;
  everyone: Rule | null;
  webhook?: boolean;
  /** The modes that a program asked for. The rest are not offered. */
  asked?: readonly Mode[];
  /** Everything of a link ends at once, so on one of its devices there is nothing to choose. */
  ends?: boolean;
};

/** The screen that changes one permission. When devices change with it and one of them gets more, it says which before it saves. */
export function Editor({ back, title, level, fresh = async () => level, follows = false, everyone, webhook = false, asked, ends = true }: EditorProps) {
  const { now, general } = level;
  const { draft, over, change } = useDraft(now);
  /** Whether it follows the general one, once somebody has said so here. */
  const [turned, setTurned] = useState<boolean | null>(null);
  const followed = follows && !!general;
  const following = turned ?? followed;
  /** What waits for a yes. */
  const [asking, setAsking] = useState<{ text: string; save: () => Promise<void> } | null>(null);
  const { busy, error, setError, run } = useSaving();
  const changed = following !== followed || (!following && !samePermission(draft, now));
  const here = useHere();
  const done = () => {
    if (here.current) goUp(back.to);
  };
  const submit = () => {
    if (!following && !GrantSchema.safeParse(draft).success) return setError(BAD_SCHEDULE);
    void run(async () => {
      const at = await fresh();
      if (following) {
        if (at.general) await at.general.use();
        return done();
      }
      const grant = over(at.now);
      const save = () => at.save(grant);
      const others = at.changes?.(grant) ?? [];
      if (others.some((one) => allowsMore(one.next, one.now))) return setAsking({ text: changesText(others), save });
      await save();
      done();
    });
  };
  return (
    <Under class="people" back={back} title={title}>
      {(now?.paused || isOver(draft)) && <p class="says">{isOver(draft) ? t('Caducado', 'Expired') : PAUSED}</p>}
      {general && (
        <div class="rows">
          <label class="row">
            <span class="text">
              <strong>{FOLLOW}</strong>
              <May grants={[general.grant]} says={summary({ grant: general.grant })} />
            </span>
            <Toggle label={FOLLOW} on={following} onTurn={setTurned} />
          </label>
        </div>
      )}
      {!following &&
        (asked?.length === 0 ? (
          <Expiry grant={draft} onChange={change} />
        ) : (
          <GrantFields grant={draft} onChange={change} webhook={webhook} {...(asked && { asked })} everyone={everyone}>
            {ends && <Expiry grant={draft} onChange={change} />}
          </GrantFields>
        ))}
      <Failure text={error} />
      {(changed || busy) && (
        <div class="actions">
          <button class="action" onClick={submit} disabled={busy}>
            {busy ? t('Guardando…', 'Saving…') : t('Guardar', 'Save')}
          </button>
        </div>
      )}
      {asking && <ConfirmSheet title={title} text={asking.text} action={t('Guardar', 'Save')} run={asking.save} onDone={done} onClose={() => setAsking(null)} />}
    </Under>
  );
}
