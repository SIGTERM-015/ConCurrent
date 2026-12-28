import { docsOf, GrantSchema, type DeviceMemberView, type Grant, type InvitationView } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { allowedModes, keyOf, linkOf, MODES, type ApiClient, type Device, type Mode } from '../api/client';
import { explain } from '../api/errors';
import { useKept } from '../api/kept';
import { dayNames, listText, modeLabel, number, percent, untilTime } from '../ui/format';
import { printURL } from '../ui/ink';
import { Icon } from '../ui/icons';
import { t } from '../ui/language';
import { ConfirmSheet, Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { isNightly } from '../ui/sky';
import { oftenText, REQUIRED, WarnRow, whenText } from '../ui/warn';
import { Avanzado } from './Avanzado';
import { Historial } from './Historial';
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

const NO_NAME = t('Sin nombre', 'No name');
const PAUSED = t('En pausa', 'Paused');
const nameOf = (m: DeviceMemberView) => m.name ?? (m.kind === 'webhook' ? 'Webhook' : NO_NAME);

export function summary(m: Pick<DeviceMemberView, 'grant'>): string {
  if (!m.grant) return t('Sin permiso para este aparato', 'No permission for this device');
  if (m.grant.expiresAt && Date.parse(m.grant.expiresAt) <= Date.now()) return t('Permiso caducado', 'Permission expired');
  if (!m.grant.paused && isFull(m.grant)) return t('Todo, sin límites', 'Everything, no limits');
  const modes = allowedModes({ grant: m.grant, owner: false }).map((mode) => modeLabel[mode].toLowerCase());
  if (m.grant.paused) return PAUSED;
  if (!modes.length) return m.grant.view ? t('Solo mirar', 'View only') : t('Nada', 'Nothing');
  const list = listText(modes);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}, ${t('hasta', 'up to')} ${percent(m.grant.maxIntensity)}`;
}

const linkSummary = ({ kind, grant }: InvitationView) =>
  `${summary({ grant })} · ${kind === 'member' ? t('Sin usar', 'Not used yet') : grant.expiresAt ? `${t('Hasta', 'Until')} ${untilTime(grant.expiresAt)}` : t('No caduca', 'Never expires')}`;

const nameOfLink = ({ name, kind }: InvitationView) => name ?? (kind === 'member' ? NO_NAME : KINDS[kind].label);

type Open = { sheet: 'invite'; kinds: readonly Kind[] } | { sheet: 'link'; link: InvitationView; fresh: boolean } | { sheet: 'person'; person: DeviceMemberView } | { sheet: 'tell' };

type Props = {
  api: ApiClient;
  device: Device;
  shared: ComponentChildren;
  onPause: () => void;
  /** The vibration before the shocks of everyone else. */
  onWarn: (warn: number | null) => void;
  onChange: () => void;
};

export function Acceso({ api, device, shared: theirs, onPause, onWarn, onChange }: Props) {
  const { toast } = useShell();
  const [read, setRead] = useKept<{ members: DeviceMemberView[]; links: InvitationView[] }>(api, `access/${device.id}`);
  /** Everyone but the owner, who needs no permission. */
  const people = read && read.members.filter((m) => m.kind !== 'owner');
  const owner = read?.members.find((m) => m.kind === 'owner');
  const links = read?.links ?? [];
  /** The device whose list is of this visit. The one kept from another shows, but acting on it could undo what changed since. */
  const [current, setCurrent] = useState<string>();
  const old = read !== null && current !== device.id;
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Open | null>(null);

  const load = async () => {
    setError('');
    try {
      const [members, links] = await Promise.all([api.members(device.id), api.invitations(device.id)]);
      setRead({ members, links });
      setCurrent(device.id);
    } catch (e) {
      setRead(null);
      setError(explain(e));
    }
  };
  useEffect(() => setOpen(null), [device.id]);
  // Also when someone else changed something here, such as their answer to being told.
  useEffect(() => void load(), [device]);

  const saved = (text: string) => {
    toast(text);
    setOpen(null);
    void load();
  };

  /** Turns one person, link or key off for a while, or on again. What they may do stays as it was. */
  const turn = async (grant: Grant, on: boolean, save: (next: Grant) => Promise<unknown>) => {
    try {
      await save({ ...grant, paused: on ? undefined : true });
    } catch (e) {
      toast(explain(e));
    }
    await load();
  };
  const turnLink = (link: InvitationView, on: boolean) => turn(link.grant, on, (grant) => api.updateInvitation(device.spaceId, link.id, grant));

  /** Nobody when it is their own. */
  const whose = (userId: string) => {
    const person = people?.find((m) => m.userId === userId);
    return person && nameOf(person);
  };
  const keys = links.filter((link) => link.kind === 'key');
  const shared = links.filter((link) => link.kind !== 'key');

  return (
    <section class="side" aria-labelledby="acceso-title">
      <div class="folio">{device.name}</div>
      <h1 id="acceso-title">{t('Acceso', 'Access')}</h1>
      <p class="intro">{t('Quién puede usarlo y con qué límites.', 'Who can use it, and with what limits.')}</p>
      <div class="between section-head">
        <h2 class="section-title">{t('Personas', 'People')}</h2>
        <span class="row-actions">
          {!device.paused && (people?.length !== 0 || links.length > 0) && (
            <button class="plain" onClick={onPause}>
              {t('Pausar a todos', 'Pause everyone')}
            </button>
          )}
          <button class="plain" onClick={() => setOpen({ sheet: 'invite', kinds: ['member', 'guest'] })}>
            {t('+ Invitar', '+ Invite')}
          </button>
        </span>
      </div>
      <div inert={old}>
        <div class="rows">
          {error ? (
            <div class="problem" role="alert">
              <p>{t('La lista no ha cargado.', 'The list did not load.')} {error}</p>
              <div class="actions">
                <button class="action" onClick={load}>
                  {t('Reintentar', 'Try again')}
                </button>
              </div>
            </div>
          ) : !people ? (
            <p class="sub pad">{t('Cargando…', 'Loading…')}</p>
          ) : (
            people.map((m, i) => (
              <div class={'row' + (m.grant?.paused ? ' off' : '')} key={m.userId}>
                <button class="opens" onClick={() => setOpen({ sheet: 'person', person: m })}>
                  <img class={'mini' + (i % 2 ? ' alt' : '')} src={printURL()} alt="" />
                  <span class="text">
                    <strong>{nameOf(m)}</strong>
                    <small>{summary(m)}</small>
                  </span>
                </button>
                {m.grant && <Switch label={mayUse(nameOf(m))} on={!m.grant.paused} onTurn={(on) => turn(m.grant!, on, (grant) => api.updateGrant(device.id, m.userId, grant))} />}
              </div>
            ))
          )}
        </div>
        {people?.length === 0 && links.length === 0 && (
          <p class="sub pad">{t('Nadie todavía. Invita con un enlace.', 'Nobody yet. Invite someone with a link.')}</p>
        )}
        {people && (
          <WarnRow
            class="row tell"
            title={t('Vibrar antes de una descarga', 'Vibrate before a shock')}
            note={device.warn === null ? requiredText([...people.filter((m) => hasRule(m.grant)).map(nameOf), ...links.filter((link) => hasRule(link.grant)).map(nameOfLink)]) : t(`Obligatorio para todos menos tú: ${whenText(device.warn).toLowerCase()}`, `Required for everyone but you: ${whenText(device.warn).toLowerCase()}`)}
            value={device.warn}
            says=""
            none={OPTIONAL}
            must
            onChange={onWarn}
          />
        )}
        {people?.some(canTell) && (
          <button class="row tell" onClick={() => setOpen({ sheet: 'tell' })}>
            <span class="text">
              <strong>{t('Avisar cuando me lo pongo', 'Tell people when I put it on')}</strong>
              <small>{toldText(people)}</small>
            </span>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        )}
        {people && <Historial key={`history/${device.id}`} api={api} device={device} />}
        {shared.length > 0 && (
          <>
            <h2 class="section-title">{t('Enlaces', 'Links')}</h2>
            <LinkRows links={shared} onTurn={turnLink} onOpen={(link) => setOpen({ sheet: 'link', link, fresh: false })} />
          </>
        )}
      </div>
      {open?.sheet === 'invite' && (
        <InviteSheet
          api={api}
          device={device}
          owner={owner}
          kinds={open.kinds}
          onClose={() => setOpen(null)}
          onMade={(link) => {
            setOpen({ sheet: 'link', link, fresh: true });
            void load();
            if (!device.ownerName) onChange();
          }}
        />
      )}
      {open?.sheet === 'link' && (
        <LinkSheet key={open.link.id} api={api} device={device} link={open.link} fresh={open.fresh} onClose={() => setOpen(null)} onSaved={saved} />
      )}
      {open?.sheet === 'tell' && people && (
        <Sheet title={t('Avisar cuando me lo pongo', 'Tell people when I put it on')} onClose={() => setOpen(null)}>
          <p>{t('Les llega una notificación, si la aceptan.', 'They get a notification, if they accept.')}</p>
          <div class="rows">
            {people.filter(canTell).map((m) => (
              <div class="row" key={m.userId}>
                <span class="text">
                  <strong>{nameOf(m)}</strong>
                  {m.told && answerText(m) && <small>{answerText(m)}</small>}
                </span>
                <Switch
                  label={t(`Avisar a ${nameOf(m)}`, `Tell ${nameOf(m)}`)}
                  on={tells(m)}
                  onTurn={async (on) => {
                    await api.setTold(device.id, m.userId, on).catch((e) => toast(explain(e)));
                    await load();
                  }}
                />
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {open?.sheet === 'person' && (
        <MemberSheet
          member={open.person}
          everyone={device.warn}
          onClose={() => setOpen(null)}
          onSave={async (grant) => {
            await api.updateGrant(device.id, open.person.userId, grant);
            saved(SAVED);
          }}
          onRemove={() => api.removeMember(device.spaceId, open.person.userId)}
          onRemoved={() => saved(t('Acceso quitado', 'Access removed'))}
        />
      )}
      {theirs}
      <Avanzado api={api} device={device} whose={whose} inert={old}>
        {people && (
          <>
            <div class="between section-head">
              <h2 class="section-title">API</h2>
              <button class="plain" onClick={() => setOpen({ sheet: 'invite', kinds: ['key'] })}>
                {t('+ Crear clave', '+ Create key')}
              </button>
            </div>
            <p class="sub">
              {t(`Usa ${device.name} desde tus programas o desde una IA.`, `Use ${device.name} from your own programs or from an AI.`)}{' '}
              <span class="unbroken">
                <a href="/openapi.json" target="_blank">
                  OpenAPI
                </a>{' '}
                ·{' '}
                <a href={docsOf(isNightly() ? 'nightly' : 'stable') + 'api/'} target="_blank" rel="noreferrer">
                  {t('Documentación', 'Docs')}
                </a>
              </span>
            </p>
            {keys.length > 0 && <LinkRows links={keys} onTurn={turnLink} onOpen={(link) => setOpen({ sheet: 'link', link, fresh: false })} />}
          </>
        )}
      </Avanzado>
    </section>
  );
}

const hasRule = (grant: Grant | null) => !!grant?.shock && grant.warn !== undefined;
/** Without a rule for everyone, who has their own. */
const requiredText = (names: string[]) =>
  names.length ? t(`Obligatorio para ${listText(names)}`, `Required for ${listText(names)}`) : OPTIONAL;

/** Only people with an account and a permission here. */
const canTell = (m: DeviceMemberView) => m.kind === 'member' && m.grant !== null;

/** A no turns the switch off. Turning it on again asks again. */
const tells = (m: DeviceMemberView) => m.told && m.takes !== false;
function answerText(m: DeviceMemberView) {
  if (m.takes === false) return t('Lo ha rechazado. Si lo enciendes, se le pregunta otra vez.', 'They said no. Turn it on to ask again.');
  if (m.takes === null) return t('Aún no ha respondido.', 'No answer yet.');
  return m.reachable ? '' : t('Lo aceptó, pero no tiene las notificaciones activadas.', 'They said yes, but their notifications are off.');
}
function toldText(people: DeviceMemberView[]) {
  const [on, no] = [people.filter(tells), people.filter((m) => m.told && !tells(m))].map((some) => listText(some.map(nameOf)));
  const refused = no && t(`Rechazado por ${no}`, `Turned down by ${no}`);
  return [on && `${t('A', 'To')} ${on}`, refused].filter(Boolean).join(' · ') || t('A nadie', 'Nobody');
}

export const mayUse = (who: string) => t(`${who} puede usarlo`, `${who} can use it`);
export function Switch({ label, on, onTurn }: { label: string; on: boolean; onTurn: (on: boolean) => Promise<void> }) {
  /** Where it was just moved to, until the server has answered. */
  const [moved, setMoved] = useState<boolean | null>(null);
  const now = moved ?? on;
  return (
    <button
      role="switch"
      class="switch"
      aria-checked={now}
      aria-label={label}
      disabled={moved !== null}
      onClick={() => (setMoved(!on), void onTurn(!on).finally(() => setMoved(null)))}
    />
  );
}

function LinkRows({ links, onOpen, onTurn }: { links: InvitationView[]; onOpen: (link: InvitationView) => void; onTurn: (link: InvitationView, on: boolean) => Promise<void> }) {
  return (
    <div class="rows">
      {links.map((link) => (
        <div class={'row' + (link.grant.paused ? ' off' : '')} key={link.id}>
          <button class="opens" onClick={() => onOpen(link)}>
            <span class="token">
              <Icon name={link.kind === 'key' ? 'clave' : 'enlace'} />
            </span>
            <span class="text">
              <strong>{nameOfLink(link)}</strong>
              <small>{linkSummary(link)}</small>
            </span>
          </button>
          {/* Nobody has used the link of one person yet, so there is nobody to turn off. */}
          {link.kind !== 'member' && <Switch label={mayUse(nameOfLink(link))} on={!link.grant.paused} onTurn={(on) => onTurn(link, on)} />}
        </div>
      ))}
    </div>
  );
}

/** Runs a save once at a time and keeps what went wrong. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (save: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await save();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function MemberSheet({
  member,
  everyone,
  onClose,
  onSave,
  onRemove,
  onRemoved,
}: {
  member: DeviceMemberView;
  everyone: number | null;
  onClose: () => void;
  onSave: (g: Grant) => Promise<void>;
  onRemove: () => Promise<void>;
  onRemoved: () => void;
}) {
  const [draft, setDraft] = useState<Grant>(member.grant ?? NO_ACCESS);
  const { busy, error, setError, run } = useSaving();
  const changed = JSON.stringify(draft) !== JSON.stringify(member.grant);
  const submit = () => {
    const grant = GrantSchema.safeParse(draft);
    if (grant.success) void run(() => onSave(grant.data));
    else setError(BAD_SCHEDULE);
  };
  const [removing, setRemoving] = useState(false);
  if (removing)
    return (
      <ConfirmSheet
        title={t(`Quitar a ${nameOf(member)}`, `Remove ${nameOf(member)}`)}
        text={t('Pierde el acceso a todos tus aparatos y se para lo que esté enviando.', 'They lose access to all your devices, and whatever they are sending stops.')}
        action={t('Quitar', 'Remove')}
        run={onRemove}
        onDone={onRemoved}
        onClose={() => setRemoving(false)}
      />
    );
  return (
    <Sheet title={nameOf(member)} onClose={onClose}>
      <p class="says">{summary({ grant: draft })}.</p>
      {!member.grant && <p>{t('Todavía no tiene permiso para este aparato. Elige qué puede hacer y guarda.', 'They have no permission for this device yet. Choose what they can do and save.')}</p>}
      <GrantFields grant={draft} onChange={setDraft} webhook={member.kind === 'webhook'} everyone={everyone}>
        <Expiry grant={draft} onChange={setDraft} />
      </GrantFields>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="actions">
        <button class="action" onClick={submit} disabled={busy || !changed}>
          {busy ? t('Guardando…', 'Saving…') : t('Guardar', 'Save')}
        </button>
        {member.kind === 'member' && (
          <button class="plain" onClick={() => setRemoving(true)}>
            {t('Quitar acceso', 'Remove access')}
          </button>
        )}
      </div>
    </Sheet>
  );
}

export const BAD_SCHEDULE = t('En el horario, el inicio y el fin no pueden ser iguales.', 'In the schedule, start and end cannot be the same.');
export const SAVED = t('Permiso guardado', 'Permission saved');

export function Expiry({ grant, onChange }: { grant: Grant; onChange: (g: Grant) => void }) {
  return (
    <label class="formrow">
      <span>{t('Caduca', 'Expires')}</span>
      <input
        type="datetime-local"
        value={grant.expiresAt ? toInput(grant.expiresAt) : ''}
        onInput={(e) => {
          const at = new Date(e.currentTarget.value);
          onChange({ ...grant, expiresAt: Number.isNaN(at.getTime()) ? undefined : at.toISOString() });
        }}
      />
    </label>
  );
}

function toInput(iso: string) {
  const at = new Date(iso);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const SECONDS = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 300, 600, 1800];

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
  everyone?: number | null;
  children?: ComponentChildren;
}) {
  const check = (key: 'view' | 'vibrate' | 'sound' | 'shock' | 'games' | 'webhooks', label: string) => (
    <label class="formrow" key={key}>
      <span>{label}</span>
      <input type="checkbox" checked={grant[key]} onChange={(e) => onChange({ ...grant, [key]: e.currentTarget.checked })} />
    </label>
  );
  /** `none` is what the end of the list that means "no limit" says and stores. */
  const seconds = (key: 'maxDuration' | 'cooldown', label: string, none: { text: string; value: number | null }) => (
    <label class="formrow">
      <span>{label}</span>
      <select
        value={String(grant[key])}
        onChange={(e) => onChange({ ...grant, [key]: e.currentTarget.value === 'null' ? null : Number(e.currentTarget.value) })}
      >
        <option value={String(none.value)}>{none.text}</option>
        {[...new Set([...SECONDS, ...(grant[key] === none.value ? [] : [grant[key]!])])]
          .sort((a, b) => a - b)
          .map((s) => (
            <option key={s} value={s}>
              {s === 0 ? t('Nada', 'None') : s % 60 ? `${number(s)} s` : `${s / 60} min`}
            </option>
          ))}
      </select>
    </label>
  );
  /** What everyone has to do counts, unless this one has to do it more often. */
  const own = grant.warn !== undefined && (everyone === null || grant.warn < everyone) ? grant.warn : null;
  const rule = own ?? everyone;
  const warn = grant.shock && (
    <WarnRow
      note={own !== null ? REQUIRED : everyone !== null && t('Como todos', 'Like everyone')}
      value={grant.warn}
      least={everyone}
      says={rule === null ? OPTIONAL : oftenText(rule)}
      none={everyone === null ? OPTIONAL : t(`Como todos: ${whenText(everyone).toLowerCase()}`, `Like everyone: ${whenText(everyone).toLowerCase()}`)}
      must
      onChange={(every) => onChange({ ...grant, warn: every ?? undefined })}
    />
  );
  const all = asked ? fullFor(asked) : FULL;
  const [full, setFull] = useState(() => isFull(grant, all));
  /** What was chosen by hand, to come back to it. */
  const custom = useRef(grant);
  const windows = (grant.schedule ?? []).map(toLocal);
  const setWindows = (next: Window[]) => onChange({ ...grant, schedule: next.length ? next.map(toUtc) : undefined });
  const change = (i: number, patch: Partial<Window>) => {
    // A half-typed time is empty and has nowhere to go yet.
    if (patch.start === '' || patch.end === '') return;
    setWindows(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  };
  return (
    <div class="grant-editor">
      <div class="modes" role="group" aria-label={t('Permisos', 'Permissions')}>
        <button
          type="button"
          aria-pressed={full}
          class={'mode-pill' + (full ? ' active' : '')}
          onClick={() => {
            if (!full) custom.current = grant;
            setFull(true);
            onChange({ ...all, webhooks: webhook, expiresAt: grant.expiresAt, paused: grant.paused, warn: grant.warn });
          }}
        >
          {t('Sin límites', 'No limits')}
        </button>
        <button
          type="button"
          aria-pressed={!full}
          class={'mode-pill' + (full ? '' : ' active')}
          onClick={() => {
            setFull(false);
            if (full) onChange({ ...custom.current, expiresAt: grant.expiresAt, paused: grant.paused, warn: grant.warn });
          }}
        >
          {t('Con límites', 'With limits')}
        </button>
      </div>
      {full ? (
        <>
          {warn}
          {children}
        </>
      ) : (
        <>
          <h3>{t('Qué puede usar', 'What they can use')}</h3>
          {(asked ?? MODES).map((mode) => check(mode, modeLabel[mode]))}
          {warn}
          <h3>{t('Límites', 'Limits')}</h3>
          <label class="formrow">
            <span>{t('Intensidad', 'Intensity')} · {percent(grant.maxIntensity)}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={grant.maxIntensity}
              onInput={(e) => onChange({ ...grant, maxIntensity: Number(e.currentTarget.value) })}
            />
          </label>
          {seconds('maxDuration', t('Tiempo máximo seguido', 'Max continuous time'), { text: t('Sin límite', 'No limit'), value: null })}
          {seconds('cooldown', t('Espera entre usos', 'Wait between uses'), { text: t('Sin espera', 'No wait'), value: 0 })}
          <details>
            <summary>{t('Más ajustes', 'More settings')}</summary>
            {check('view', t('Ver el estado', 'See its status'))}
            {!asked && check('games', t('Juegos', 'Games'))}
            {webhook && check('webhooks', 'Webhooks')}
            {children}
            <div class="between spaced">
              <span>{t('Horario, en tu hora', 'Schedule, in your time')}</span>
              <button type="button" class="plain" onClick={() => setWindows([...windows, { day: 5, start: '20:00', end: '23:00' }])}>
                {t('+ Horario', '+ Hours')}
              </button>
            </div>
            {windows.length === 0 && <p class="sub">{t('A cualquier hora.', 'At any time.')}</p>}
            {windows.map((w, i) => (
              <div class="window-row" key={i}>
                <select aria-label={t(`Día del horario ${i + 1}`, `Day of hours ${i + 1}`)} value={w.day} onChange={(e) => change(i, { day: Number(e.currentTarget.value) })}>
                  {dayNames.map((label, day) => (
                    <option key={day} value={day}>
                      {label}
                    </option>
                  ))}
                </select>
                <input type="time" aria-label={t(`Inicio del horario ${i + 1}`, `Start of hours ${i + 1}`)} value={w.start} onInput={(e) => change(i, { start: e.currentTarget.value })} />
                <span>{t('a', 'to')}</span>
                <input type="time" aria-label={t(`Fin del horario ${i + 1}`, `End of hours ${i + 1}`)} value={w.end} onInput={(e) => change(i, { end: e.currentTarget.value })} />
                <button type="button" class="plain" aria-label={t(`Quitar el horario ${i + 1}`, `Remove hours ${i + 1}`)} onClick={() => setWindows(windows.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
          </details>
        </>
      )}
    </div>
  );
}

/** An access that stays in the person's own account, or a link that anyone can open without one. */
const KINDS = {
  member: { label: t('Una persona', 'One person'), note: t('Entra con su cuenta. El enlace sirve una sola vez.', 'They sign in with their own account. The link works once.') },
  guest: { label: t('Enlace público', 'Public link'), note: t('Sin cuenta. Entra cualquiera que tenga el enlace, y lo usan de uno en uno.', 'No account. Anyone with the link gets in, and they use it one at a time.') },
  key: { label: t('Clave de API', 'API key'), note: t('Para tus programas, o para una IA con MCP.', 'For your own programs, or for an AI with MCP.') },
} as const;
type Kind = keyof typeof KINDS;
const OPTIONAL = t('Opcional', 'Optional');

function InviteSheet({
  api,
  device,
  owner,
  kinds,
  onClose,
  onMade,
}: {
  api: ApiClient;
  device: Device;
  owner: DeviceMemberView | undefined;
  /** What can be made here. More than one gives a choice. */
  kinds: readonly Kind[];
  onClose: () => void;
  onMade: (link: InvitationView) => void;
}) {
  const [kind, setKind] = useState<Kind>(kinds[0]!);
  const [name, setName] = useState('');
  const [myName, setMyName] = useState('');
  const [grant, setGrant] = useState<Grant>(NO_ACCESS);
  const [hours, setHours] = useState(0);
  const { busy, error, setError, run } = useSaving();

  const submit = () => {
    const checked = GrantSchema.safeParse(grant);
    if (!checked.success) return setError(BAD_SCHEDULE);
    const ends = kind !== 'member' && hours > 0 && { expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString() };
    void run(async () => {
      if (owner && myName.trim()) await api.renameMember(device.spaceId, owner.userId, myName.trim());
      onMade(
        await api.invite(device.id, { kind, name: name.trim() || undefined, grant: { ...checked.data, ...ends } }),
      );
    });
  };
  return (
    <Sheet title={kind === 'key' ? t('Nueva clave', 'New key') : t('Invitar', 'Invite')} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), submit())}>
        {kinds.length > 1 && (
          <div class="modes" role="group" aria-label={t('Tipo de acceso', 'Kind of access')}>
            {kinds.map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={kind === k}
                class={'mode-pill' + (kind === k ? ' active' : '')}
                onClick={() => {
                  setKind(k);
                  // Each kind ends in its own way.
                  setGrant({ ...grant, expiresAt: undefined });
                }}
              >
                {KINDS[k].label}
              </button>
            ))}
          </div>
        )}
        <p>{KINDS[kind].note}</p>
        <label class="ink-field">
          <span>{kind === 'member' ? t('Su nombre', 'Their name') : kind === 'guest' ? t('Nombre del enlace', 'Link name') : t('Nombre de la clave', 'Key name')}</span>
          <input
            class="ink-input"
            required={kind === 'member'}
            pattern=".*\S.*"
            maxLength={40}
            autoComplete="off"
            placeholder={kind === 'member' ? '' : OPTIONAL}
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        {kind !== 'key' && owner && !owner.name && (
          <label class="ink-field">
            <span>{t('Tu nombre', 'Your name')}</span>
            <input class="ink-input" maxLength={40} autoComplete="off" placeholder={OPTIONAL} value={myName} onInput={(e) => setMyName(e.currentTarget.value)} />
            <small>{t('Lo verá quien invites.', 'The people you invite will see it.')}</small>
          </label>
        )}
        <p class="says">{summary({ grant })}.</p>
        <GrantFields grant={grant} onChange={setGrant} everyone={device.warn}>
          {kind === 'member' && <Expiry grant={grant} onChange={setGrant} />}
        </GrantFields>
        {kind !== 'member' && (
          <label class="formrow">
            <span>{t('Dura', 'Lasts')}</span>
            <select value={hours} onChange={(e) => setHours(Number(e.currentTarget.value))}>
              <option value={0}>{t('Hasta anularlo', 'Until revoked')}</option>
              <option value={1}>{t('1 hora', '1 hour')}</option>
              <option value={4}>{t('4 horas', '4 hours')}</option>
              <option value={12}>{t('12 horas', '12 hours')}</option>
              <option value={24}>{t('1 día', '1 day')}</option>
              <option value={72}>{t('3 días', '3 days')}</option>
            </select>
          </label>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <button class="action big" type="submit" disabled={busy}>
          {busy ? t('Creando…', 'Creating…') : kind === 'key' ? t('Crear clave', 'Create key') : t('Crear enlace', 'Create link')}
        </button>
      </form>
    </Sheet>
  );
}

const COPY = t('Copiar', 'Copy');
const COPIED = t('Copiado', 'Copied');

/** A link that was sent: send it again, change what it allows or take it back. */
function LinkSheet({
  api,
  device,
  link,
  fresh,
  onClose,
  onSaved,
}: {
  api: ApiClient;
  device: Device;
  link: InvitationView;
  fresh: boolean;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const [grant, setGrant] = useState(link.grant);
  const [copied, setCopied] = useState('');
  const [revoking, setRevoking] = useState(false);
  const { busy, error, setError, run } = useSaving();
  const { toast } = useShell();
  const url = linkOf(link);
  const key = link.kind === 'key';
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => setCopied(text), () => toast(t('No se ha podido copiar. Cópialo a mano.', 'Could not copy it. Copy it by hand.')));
  const save = (next: Grant, text: string) =>
    run(async () => {
      await api.updateInvitation(device.spaceId, link.id, next);
      onSaved(text);
    });
  const changed = JSON.stringify(grant) !== JSON.stringify(link.grant);

  if (revoking)
    return (
      <ConfirmSheet
        title={key ? t('Anular la clave', 'Revoke the key') : t('Anular el enlace', 'Revoke the link')}
        text={link.kind === 'member' ? t('Nadie podrá entrar con él.', 'Nobody will be able to use it.') : t('Deja de funcionar y se para lo que esté enviando.', 'It stops working, and so does whatever it is sending.')}
        action={t('Anular', 'Revoke')}
        run={() => api.revokeInvitation(device.spaceId, link.id)}
        onDone={() => onSaved(key ? t('Clave anulada', 'Key revoked') : t('Enlace anulado', 'Link revoked'))}
        onClose={() => setRevoking(false)}
      />
    );
  return (
    <Sheet title={!fresh ? nameOfLink(link) : key ? t('Clave creada', 'Key created') : t('Enlace creado', 'Link created')} onClose={onClose}>
      <p>
        {link.kind === 'member'
          ? t(`Envíaselo a ${link.name ?? 'esa persona'}. Cuando entre con su cuenta, saldrá en Personas.`, `Send it to ${link.name ?? 'them'}. Once they sign in, they show up under People.`)
          : `${link.grant.expiresAt ? `${t('Funciona hasta', 'Works until')} ${untilTime(link.grant.expiresAt)}` : t('No caduca', 'Never expires')}. ${key ? t('Va en la cabecera «Authorization: Bearer».', 'It goes in the “Authorization: Bearer” header.') : t('No hace falta cuenta.', 'No account needed.')}`}
      </p>
      <p class="says">{summary({ grant })}.</p>
      {key ? (
        ([[t('Clave', 'Key'), keyOf(link)], [t('Dirección de la API', 'API address'), `${location.origin}/api/v1`], ['OpenAPI', `${location.origin}/openapi.json`], [t('Dirección MCP, para una IA', 'MCP address, for an AI'), `${location.origin}/mcp`]] as const).map(([label, value]) => (
          <div class="between" key={label}>
            <label class="ink-field grow">
              <span>{label}</span>
              <input class="ink-input" readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <button class="plain" aria-label={`${COPY} ${label}`} onClick={() => copy(value)}>
              {copied === value ? COPIED : COPY}
            </button>
          </div>
        ))
      ) : (
        <>
          <p class="code">{link.id}</p>
          <input class="ink-input" readOnly value={url} aria-label={t('Enlace de invitación', 'Invitation link')} onFocus={(e) => e.currentTarget.select()} />
        </>
      )}
      <div class="actions">
        {!key && 'share' in navigator && (
          // Closing the share menu without choosing is not a failure.
          <button class="action" onClick={() => navigator.share({ url }).catch(() => {})}>
            {t('Enviar', 'Send')}
          </button>
        )}
        {!key && (
          <button class={'share' in navigator ? 'plain' : 'action'} onClick={() => copy(url)}>
            {copied ? COPIED : t('Copiar enlace', 'Copy link')}
          </button>
        )}
        <button class="plain" onClick={() => setRevoking(true)}>
          {t('Anular', 'Revoke')}
        </button>
      </div>
      <details class="spaced">
        <summary>{t('Cambiar permisos', 'Change permissions')}</summary>
        <GrantFields grant={grant} onChange={setGrant} everyone={device.warn}>
          <Expiry grant={grant} onChange={setGrant} />
        </GrantFields>
        <div class="actions">
          <button
            class="action"
            disabled={busy || !changed}
            onClick={() => {
              const checked = GrantSchema.safeParse(grant);
              if (!checked.success) return setError(BAD_SCHEDULE);
              void save(checked.data, SAVED);
            }}
          >
            {busy ? t('Guardando…', 'Saving…') : t('Guardar', 'Save')}
          </button>
        </div>
      </details>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
