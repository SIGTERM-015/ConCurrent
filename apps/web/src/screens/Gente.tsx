import { GrantSchema, type DeviceMemberView, type Grant } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import { allowedModes, type ApiClient, type Device, type Invitation } from '../api/client';
import { explain } from '../api/errors';
import { dayNames, modeLabel, untilTime } from '../ui/format';
import { printURL } from '../ui/ink';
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

export function Gente({ api, device, onChange }: { api: ApiClient; device: Device; onChange: () => void }) {
  const { toast } = useShell();
  const [people, setPeople] = useState<DeviceMemberView[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<DeviceMemberView | 'invite' | null>(null);

  const load = async () => {
    setError('');
    try {
      setPeople(await api.members(device.id));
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
        <button class="plain" onClick={() => setOpen('invite')}>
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
            <button class="row" key={m.userId} onClick={() => setOpen(m)}>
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
      <p class="sub pad">Quien entra con un enlace de invitado no sale en esta lista.</p>
      {open === 'invite' ? (
        <InviteSheet api={api} device={device} onClose={() => setOpen(null)} />
      ) : open?.kind === 'owner' ? (
        <OwnerSheet
          name={open.name}
          onClose={() => setOpen(null)}
          onSave={async (name) => {
            await api.renameMember(device.spaceId, open.userId, name);
            saved('Guardado');
            onChange();
          }}
        />
      ) : (
        open && (
          <MemberSheet
            member={open}
            onClose={() => setOpen(null)}
            onSave={async (grant) => {
              await api.updateGrant(device.id, open.userId, grant);
              saved('Permiso guardado');
            }}
          />
        )
      )}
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
}: {
  member: DeviceMemberView;
  onClose: () => void;
  onSave: (g: Grant) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Grant>(member.grant ?? NO_ACCESS);
  const { busy, error, setError, run } = useSaving();
  const changed = JSON.stringify(draft) !== JSON.stringify(member.grant);
  const submit = () => {
    const grant = GrantSchema.safeParse(draft);
    if (grant.success) void run(() => onSave(grant.data));
    else setError('Revisa los horarios: el inicio y el fin no pueden ser iguales.');
  };
  return (
    <Sheet title={nameOf(member)} onClose={onClose}>
      <p class="says">{summary({ kind: member.kind, grant: draft })}.</p>
      {!member.grant && <p>Todavía no tiene permiso para este aparato. No lo tendrá hasta que guardes.</p>}
      <GrantFields grant={draft} onChange={setDraft} webhook={member.kind === 'webhook'}>
        <label class="formrow">
          <span>Caduca</span>
          <input
            type="datetime-local"
            value={draft.expiresAt ? toInput(draft.expiresAt) : ''}
            onInput={(e) => {
              const at = new Date(e.currentTarget.value);
              setDraft({ ...draft, expiresAt: Number.isNaN(at.getTime()) ? undefined : at.toISOString() });
            }}
          />
        </label>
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
        <button class="plain" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Sheet>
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
  children?: preact.ComponentChildren;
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
      {grant.shock && <p class="warn">Podrá darte descargas de hasta {grant.maxIntensity} %.</p>}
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

function InviteSheet({ api, device, onClose }: { api: ApiClient; device: Device; onClose: () => void }) {
  const [grant, setGrant] = useState<Grant>(NO_ACCESS);
  const [hours, setHours] = useState(4);
  const [made, setMade] = useState<Invitation | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const { busy, error, setError, run } = useSaving();
  const { toast } = useShell();

  if (made && revoking)
    return (
      <ConfirmSheet
        title="Anular el enlace"
        text="Quien lo tenga dejará de poder entrar, y se para lo que esté enviando."
        action="Anular"
        run={() => api.revokeInvitation(device.spaceId, made.id)}
        onDone={() => {
          toast('Enlace anulado');
          onClose();
        }}
        onClose={() => setRevoking(false)}
      />
    );
  if (made)
    return (
      <Sheet title="Enlace listo" onClose={onClose}>
        <p>Funciona hasta {untilTime(made.expiresAt)}, sin cuenta. Quien lo tenga puede entrar: envíalo solo a esa persona.</p>
        <p class="says">{summary({ kind: 'member', grant })}.</p>
        <input class="ink-input" readOnly value={made.url} aria-label="Enlace de invitación" onFocus={(e) => e.currentTarget.select()} />
        <p class="sub">Si quieres anularlo antes de tiempo, hazlo ahora: después no podrás desde aquí.</p>
        <div class="actions">
          <button class="action" onClick={() => navigator.clipboard.writeText(made.url).then(() => setCopied(true), () => toast('Copia el enlace a mano'))}>
            {copied ? 'Copiado' : 'Copiar enlace'}
          </button>
          <button class="plain" onClick={() => setRevoking(true)}>
            Anular
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet title="Invitar" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
          const checked = GrantSchema.required({ expiresAt: true }).safeParse({ ...grant, expiresAt });
          if (!checked.success) return setError('Revisa los horarios: el inicio y el fin no pueden ser iguales.');
          void run(async () => setMade(await api.inviteGuest(device.id, checked.data)));
        }}
      >
        <p class="says">{summary({ kind: 'member', grant })}.</p>
        <GrantFields grant={grant} onChange={setGrant} />
        <label class="formrow">
          <span>Dura</span>
          <select value={hours} onChange={(e) => setHours(Number(e.currentTarget.value))}>
            <option value={1}>1 hora</option>
            <option value={4}>4 horas</option>
            <option value={12}>12 horas</option>
            <option value={24}>1 día</option>
            <option value={72}>3 días</option>
          </select>
        </label>
        <p class="sub">Todo va dentro del enlace. Para cambiarlo, crea otro.</p>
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
