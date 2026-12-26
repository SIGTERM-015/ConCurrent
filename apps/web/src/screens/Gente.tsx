import { GrantSchema, type DeviceMemberView, type Grant, type InvitationView } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { allowedModes, linkOf, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { dayNames, modeLabel, untilTime } from '../ui/format';
import { printURL } from '../ui/ink';
import { Icon } from '../ui/icons';
import { ConfirmSheet, Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { toLocal, toUtc, type Window } from '../ui/zone';

/** Where a new permission starts: they can look, and nothing else. */
const NO_ACCESS: Grant = {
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

const nameOf = (m: DeviceMemberView) => m.name ?? (m.kind === 'owner' ? 'Tú' : m.kind === 'webhook' ? 'Webhook' : 'Sin nombre');

export function summary(m: Pick<DeviceMemberView, 'kind' | 'grant'>): string {
  if (m.kind === 'owner') return 'Lleva el aparato · Sin tope';
  if (!m.grant) return 'Sin permiso para este aparato';
  if (m.grant.expiresAt && Date.parse(m.grant.expiresAt) <= Date.now()) return 'Permiso caducado';
  const modes = allowedModes({ grant: m.grant, owner: false }).map((mode) => modeLabel[mode].toLowerCase());
  if (!modes.length) return m.grant.view ? 'Solo mirar' : 'No puede ver ni usar nada';
  const list = new Intl.ListFormat('es').format(modes);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}, hasta ${m.grant.maxIntensity} %`;
}

const linkSummary = ({ kind, grant }: InvitationView) =>
  `${summary({ kind: 'member', grant })} · ${kind === 'member' ? 'Sin usar' : grant.expiresAt ? `Hasta ${untilTime(grant.expiresAt)}` : 'Sin caducidad'}`;

const nameOfLink = ({ name, kind }: InvitationView) => name ?? (kind === 'guest' ? 'Enlace público' : 'Sin nombre');

type Open = { sheet: 'invite' } | { sheet: 'link'; link: InvitationView; fresh: boolean } | { sheet: 'person'; person: DeviceMemberView };

export function Gente({ api, device, onChange }: { api: ApiClient; device: Device; onChange: () => void }) {
  const { toast } = useShell();
  const [people, setPeople] = useState<DeviceMemberView[] | null>(null);
  const [links, setLinks] = useState<InvitationView[]>([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Open | null>(null);

  const load = async () => {
    setError('');
    try {
      const [members, invitations] = await Promise.all([api.members(device.id), api.invitations(device.id)]);
      setPeople(members);
      setLinks(invitations);
    } catch (e) {
      setPeople(null);
      setError(explain(e));
    }
  };
  useEffect(() => {
    setPeople(null);
    setOpen(null);
    void load();
  }, [device.id]);

  const saved = (text: string) => {
    toast(text);
    setOpen(null);
    void load();
  };

  return (
    <section class="side" aria-labelledby="gente-title">
      <div class="folio">{device.name}</div>
      <h1 id="gente-title">Gente</h1>
      <p class="intro">Quién puede tocar, y hasta dónde.</p>
      <div class="between section-head">
        <h2 class="section-title">Con acceso</h2>
        <button class="plain" onClick={() => setOpen({ sheet: 'invite' })}>
          + Invitar
        </button>
      </div>
      <div class="rows">
        {error ? (
          <div class="problem" role="alert">
            <p>No he podido cargar la lista. {error}</p>
            <div class="actions">
              <button class="action" onClick={load}>
                Reintentar
              </button>
            </div>
          </div>
        ) : !people ? (
          <p class="sub pad">Cargando…</p>
        ) : (
          people.map((m, i) => (
            <button class="row" key={m.userId} onClick={() => setOpen({ sheet: 'person', person: m })}>
              <img class={'mini' + (i % 2 ? ' alt' : '')} src={printURL()} alt="" />
              <span class="text">
                <strong>{nameOf(m)}</strong>
                <small>{summary(m)}</small>
              </span>
              <span class="arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          ))
        )}
      </div>
      {people?.length === 1 && links.length === 0 && (
        <p class="sub pad">Solo tú, de momento. Invita a alguien con un enlace: no necesita tener aparato.</p>
      )}
      {people && links.length > 0 && (
        <>
          <h2 class="section-title">Enlaces</h2>
          <div class="rows">
            {links.map((link) => (
              <button class="row" key={link.id} onClick={() => setOpen({ sheet: 'link', link, fresh: false })}>
                <span class="token">
                  <Icon name="Conexiones" />
                </span>
                <span class="text">
                  <strong>{nameOfLink(link)}</strong>
                  <small>{linkSummary(link)}</small>
                </span>
                <span class="arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {open?.sheet === 'invite' && (
        <InviteSheet
          api={api}
          device={device}
          owner={people?.find((m) => m.kind === 'owner')}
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
      {open?.sheet === 'person' &&
        (open.person.kind === 'owner' ? (
          <OwnerSheet
            name={open.person.name}
            onClose={() => setOpen(null)}
            onSave={async (name) => {
              await api.renameMember(device.spaceId, open.person.userId, name);
              saved('Guardado');
              onChange();
            }}
          />
        ) : (
          <MemberSheet
            member={open.person}
            onClose={() => setOpen(null)}
            onSave={async (grant) => {
              await api.updateGrant(device.id, open.person.userId, grant);
              saved('Permiso guardado');
            }}
            onRemove={() => api.removeMember(device.spaceId, open.person.userId)}
            onRemoved={() => saved('Acceso quitado')}
          />
        ))}
    </section>
  );
}

/** Runs a save once at a time and keeps what went wrong. */
function useSaving() {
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

function OwnerSheet({ name, onClose, onSave }: { name: string | null; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [draft, setDraft] = useState(name ?? '');
  const { busy, error, run } = useSaving();
  return (
    <Sheet title="Tú" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) void run(() => onSave(draft.trim()));
        }}
      >
        <p>Llevas el aparato. No tienes tope, tiempo máximo ni pausas.</p>
        <label class="ink-field">
          <span>Tu nombre</span>
          <input class="ink-input" required maxLength={40} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
          <small>Quien invites verá «Con {draft.trim() || '…'}».</small>
        </label>
        {error && <p class="error">{error}</p>}
        <div class="actions">
          <button class="action" type="submit" disabled={busy}>
            Guardar
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function MemberSheet({
  member,
  onClose,
  onSave,
  onRemove,
  onRemoved,
}: {
  member: DeviceMemberView;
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
        title={`Quitar a ${nameOf(member)}`}
        text="Pierde el acceso a todos tus aparatos y se corta lo que esté enviando."
        action="Quitar"
        run={onRemove}
        onDone={onRemoved}
        onClose={() => setRemoving(false)}
      />
    );
  return (
    <Sheet title={nameOf(member)} onClose={onClose}>
      <p class="says">{summary({ kind: member.kind, grant: draft })}.</p>
      {!member.grant && <p>Todavía no tiene permiso para este aparato. No lo tendrá hasta que guardes.</p>}
      <GrantFields grant={draft} onChange={setDraft} webhook={member.kind === 'webhook'}>
        <Expiry grant={draft} onChange={setDraft} />
      </GrantFields>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="actions">
        <button class="action" onClick={submit} disabled={busy || !changed}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
        {member.kind === 'member' && (
          <button class="plain" onClick={() => setRemoving(true)}>
            Quitar acceso
          </button>
        )}
      </div>
    </Sheet>
  );
}

const BAD_SCHEDULE = 'Revisa los horarios: el inicio y el fin no pueden ser iguales.';

function Expiry({ grant, onChange }: { grant: Grant; onChange: (g: Grant) => void }) {
  return (
    <label class="formrow">
      <span>Caduca</span>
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

function GrantFields({
  grant,
  onChange,
  webhook = false,
  children,
}: {
  grant: Grant;
  onChange: (g: Grant) => void;
  webhook?: boolean;
  children?: ComponentChildren;
}) {
  const check = (key: 'view' | 'vibrate' | 'sound' | 'shock' | 'games' | 'webhooks', label: string) => (
    <label class="formrow">
      <span>{label}</span>
      <input type="checkbox" checked={grant[key]} onChange={(e) => onChange({ ...grant, [key]: e.currentTarget.checked })} />
    </label>
  );
  const seconds = (key: 'maxDuration' | 'cooldown', label: string) => (
    <label class="formrow">
      <span>{label}</span>
      <input
        class="num"
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        value={grant[key]}
        onInput={(e) => onChange({ ...grant, [key]: Math.max(0, Number(e.currentTarget.value) || 0) })}
      />
    </label>
  );
  const windows = (grant.schedule ?? []).map(toLocal);
  const setWindows = (next: Window[]) => onChange({ ...grant, schedule: next.length ? next.map(toUtc) : undefined });
  const change = (i: number, patch: Partial<Window>) => {
    // A half-typed time is empty and has nowhere to go yet.
    if (patch.start === '' || patch.end === '') return;
    setWindows(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  };
  return (
    <div class="grant-editor">
      <h3>Qué puede usar</h3>
      {check('vibrate', 'Vibración')}
      {check('sound', 'Sonido')}
      {check('shock', 'Electro')}
      <h3>Hasta dónde</h3>
      <label class="formrow">
        <span>Tope · {grant.maxIntensity} %</span>
        <input
          type="range"
          min={0}
          max={100}
          value={grant.maxIntensity}
          onInput={(e) => onChange({ ...grant, maxIntensity: Number(e.currentTarget.value) })}
        />
      </label>
      {seconds('maxDuration', 'Segundos seguidos')}
      {seconds('cooldown', 'Segundos de pausa entre toques')}
      <details>
        <summary>Más ajustes</summary>
        {check('view', 'Ver el estado')}
        {check('games', 'Jugar')}
        {webhook && check('webhooks', 'Webhooks')}
        {children}
        <div class="between spaced">
          <span>Horario, en tu hora</span>
          <button type="button" class="plain" onClick={() => setWindows([...windows, { day: 5, start: '20:00', end: '23:00' }])}>
            + Franja
          </button>
        </div>
        {windows.length === 0 && <p class="sub">Siempre.</p>}
        {windows.map((w, i) => (
          <div class="window-row" key={i}>
            <select aria-label={`Día de la franja ${i + 1}`} value={w.day} onChange={(e) => change(i, { day: Number(e.currentTarget.value) })}>
              {dayNames.map((label, day) => (
                <option key={day} value={day}>
                  {label}
                </option>
              ))}
            </select>
            <input type="time" aria-label={`Inicio de la franja ${i + 1}`} value={w.start} onInput={(e) => change(i, { start: e.currentTarget.value })} />
            <span>a</span>
            <input type="time" aria-label={`Fin de la franja ${i + 1}`} value={w.end} onInput={(e) => change(i, { end: e.currentTarget.value })} />
            <button type="button" class="plain" aria-label={`Quitar la franja ${i + 1}`} onClick={() => setWindows(windows.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
      </details>
    </div>
  );
}

/** An access that stays in the person's own account, or a link that anyone can open without one. */
const KINDS = {
  member: { label: 'Una persona', note: 'Entra con su cuenta, y se queda hasta que se lo quites. El enlace sirve una sola vez.' },
  guest: { label: 'Enlace público', note: 'Sin cuenta. Entra cualquiera que tenga el enlace, de uno en uno a los mandos.' },
} as const;

function InviteSheet({
  api,
  device,
  owner,
  onClose,
  onMade,
}: {
  api: ApiClient;
  device: Device;
  owner: DeviceMemberView | undefined;
  onClose: () => void;
  onMade: (link: InvitationView) => void;
}) {
  const [kind, setKind] = useState<keyof typeof KINDS>('member');
  const [name, setName] = useState('');
  const [myName, setMyName] = useState('');
  const [grant, setGrant] = useState<Grant>(NO_ACCESS);
  const [hours, setHours] = useState(0);
  const { busy, error, setError, run } = useSaving();

  const submit = () => {
    const checked = GrantSchema.safeParse(grant);
    if (!checked.success) return setError(BAD_SCHEDULE);
    const ends = kind === 'guest' && hours > 0 && { expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString() };
    void run(async () => {
      if (owner && myName.trim()) await api.renameMember(device.spaceId, owner.userId, myName.trim());
      onMade(
        await api.invite(device.id, { kind, name: name.trim() || undefined, grant: { ...checked.data, ...ends } }),
      );
    });
  };
  return (
    <Sheet title="Invitar" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), submit())}>
        <div class="modes" role="group" aria-label="Tipo de acceso">
          {(['member', 'guest'] as const).map((k) => (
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
        <p>{KINDS[kind].note}</p>
        <label class="ink-field">
          <span>{kind === 'member' ? '¿A quién invitas?' : 'Nombre del enlace'}</span>
          <input
            class="ink-input"
            required={kind === 'member'}
            pattern=".*\S.*"
            maxLength={40}
            autoComplete="off"
            placeholder={kind === 'member' ? 'Su nombre' : 'Opcional'}
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        {owner && !owner.name && (
          <label class="ink-field">
            <span>¿Y tú, cómo te llamas?</span>
            <input class="ink-input" maxLength={40} autoComplete="off" placeholder="Opcional" value={myName} onInput={(e) => setMyName(e.currentTarget.value)} />
            <small>Lo verá en la invitación y en el mando.</small>
          </label>
        )}
        <p class="says">{summary({ kind: 'member', grant })}.</p>
        <GrantFields grant={grant} onChange={setGrant}>
          {kind === 'member' && <Expiry grant={grant} onChange={setGrant} />}
        </GrantFields>
        {kind === 'guest' && (
          <label class="formrow">
            <span>Dura</span>
            <select value={hours} onChange={(e) => setHours(Number(e.currentTarget.value))}>
              <option value={0}>Hasta que lo anule</option>
              <option value={1}>1 hora</option>
              <option value={4}>4 horas</option>
              <option value={12}>12 horas</option>
              <option value={24}>1 día</option>
              <option value={72}>3 días</option>
            </select>
          </label>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <button class="action big" type="submit" disabled={busy}>
          {busy ? 'Creando…' : 'Crear enlace'}
        </button>
      </form>
    </Sheet>
  );
}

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
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const { busy, error, setError, run } = useSaving();
  const { toast } = useShell();
  const url = linkOf(link);
  const changed = JSON.stringify(grant) !== JSON.stringify(link.grant);

  if (revoking)
    return (
      <ConfirmSheet
        title="Anular el enlace"
        text={link.kind === 'guest' ? 'Deja de funcionar y se corta lo que esté enviando.' : 'Nadie podrá entrar con él.'}
        action="Anular"
        run={() => api.revokeInvitation(device.spaceId, link.id)}
        onDone={() => onSaved('Enlace anulado')}
        onClose={() => setRevoking(false)}
      />
    );
  return (
    <Sheet title={fresh ? 'Enlace listo' : nameOfLink(link)} onClose={onClose}>
      <p>
        {link.kind === 'member'
          ? `Envíaselo a ${link.name ?? 'esa persona'}. Al abrirlo entra con su cuenta, y saldrá en «Con acceso».`
          : `Funciona hasta ${link.grant.expiresAt ? untilTime(link.grant.expiresAt) : 'que lo anules'}, sin cuenta.`}
      </p>
      <p class="says">{summary({ kind: 'member', grant })}.</p>
      <p class="code">{link.id}</p>
      <input class="ink-input" readOnly value={url} aria-label="Enlace de invitación" onFocus={(e) => e.currentTarget.select()} />
      <div class="actions">
        {'share' in navigator && (
          // Closing the share menu without choosing is not a failure.
          <button class="action" onClick={() => navigator.share({ url }).catch(() => {})}>
            Enviar
          </button>
        )}
        <button
          class={'share' in navigator ? 'plain' : 'action'}
          onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => toast('Copia el enlace a mano'))}
        >
          {copied ? 'Copiado' : 'Copiar enlace'}
        </button>
        <button class="plain" onClick={() => setRevoking(true)}>
          Anular
        </button>
      </div>
      <details class="spaced">
        <summary>Cambiar lo que permite</summary>
        <GrantFields grant={grant} onChange={setGrant}>
          <Expiry grant={grant} onChange={setGrant} />
        </GrantFields>
        <div class="actions">
          <button
            class="action"
            disabled={busy || !changed}
            onClick={() => {
              const checked = GrantSchema.safeParse(grant);
              if (!checked.success) return setError(BAD_SCHEDULE);
              void run(async () => {
                await api.updateInvitation(device.spaceId, link.id, checked.data);
                onSaved('Permiso guardado');
              });
            }}
          >
            {busy ? 'Guardando…' : 'Guardar'}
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
