import { GrantSchema, type Grant } from '@concurrent/core';
import { useEffect, useState } from 'preact/hooks';
import { EMPTY_MEMBER_GRANT, type ApiClient, type Device, type Invitation, type Member } from '../api/client';
import { dayNames, shortTime } from '../ui/format';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

type ScheduleWindow = NonNullable<Grant['schedule']>[number];

function role(m: Member) {
  if (m.kind === 'owner') return 'Lleva el dispositivo';
  if (m.kind === 'guest') return m.expiresAt ? `Invitado hasta las ${shortTime(m.expiresAt)}` : 'Invitado';
  return 'Acceso permanente';
}

function grantSummary(m: Member): string {
  if (m.kind === 'owner') return 'Control completo · Sin tope';
  const modes: string[] = [];
  if (m.grant.vibrate) modes.push('Vibración');
  if (m.grant.sound) modes.push('Sonido');
  if (m.grant.shock) modes.push('Electro');
  const modeText = modes.length ? modes.join(', ') : 'Solo ver';
  return `${modeText} · Tope ${m.grant.maxIntensity} % · ${m.grant.maxDuration} s`;
}

function toDatetimeLocal(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fromDatetimeLocal(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toISOString();
}

export function Gente({ api, device, toast }: { api: ApiClient; device: Device; toast: (t: string) => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [open, setOpen] = useState<Member | 'invite' | null>(null);
  const reload = () => api.members(device.id).then(setMembers, () => setMembers([]));
  useEffect(() => {
    void reload();
  }, [device.id]);
  const owner = device.ownerName;

  return (
    <section class="side" aria-labelledby="gente-title">
      <div class="folio">Sesión compartida</div>
      <h1 id="gente-title">Gente</h1>
      <p class="intro">
        {device.isOwner
          ? 'Quién tiene acceso a tu dispositivo y los límites exactos de cada permiso.'
          : `Quién tiene acceso al dispositivo de ${owner}, y qué puede hacer con él.`}
      </p>
      {device.agreement && (
        <div class="band">
          <div class="subtle-label">El acuerdo de {owner}</div>
          <p>«{device.agreement}»</p>
          <div class="sub">
            Tope del {device.cap} % · Nivel de partida del {device.start} %
          </div>
        </div>
      )}
      <div class="between section-head">
        <h2 class="section-title">Con acceso</h2>
        <button class="plain" onClick={() => setOpen('invite')}>
          + Invitar
        </button>
      </div>
      <div class="rows">
        {members === null && <p class="sub pad">Cargando…</p>}
        {members?.map((m, i) => (
          <button class="row" key={m.id} onClick={() => setOpen(m)}>
            <img class={'mini' + (i % 2 ? ' alt' : '')} src={printURL()} alt="" />
            <span class="text">
              <strong>{m.name}</strong>
              <small>
                {role(m)} · {grantSummary(m)}
              </small>
            </span>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        ))}
      </div>
      {open === 'invite' && (
        <InviteSheet
          api={api}
          device={device}
          onClose={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
      {open && open !== 'invite' && (
        <MemberSheet
          member={open}
          device={device}
          onClose={() => setOpen(null)}
          onSave={async (grant) => {
            try {
              await api.updateGrant(device.id, open.id, grant);
              toast('Permisos guardados');
              await reload();
              setOpen(null);
            } catch {
              toast('No se pudieron guardar los permisos');
            }
          }}
        />
      )}
    </section>
  );
}

function MemberSheet({
  member,
  device,
  onClose,
  onSave,
}: {
  member: Member;
  device: Device;
  onClose: () => void;
  onSave: (g: Grant) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Grant>(() => structuredClone(member.grant));
  const [expiryInput, setExpiryInput] = useState(() => toDatetimeLocal(member.grant.expiresAt ?? member.expiresAt));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const schedule = draft.schedule ?? [];

  const updateWindow = (idx: number, patch: Partial<ScheduleWindow>) => {
    const next = schedule.map((w, i) => (i === idx ? { ...w, ...patch } : w));
    setDraft({ ...draft, schedule: next });
  };

  const addWindow = () => {
    setDraft({
      ...draft,
      schedule: [...schedule, { day: 5, start: '20:00', end: '23:00' }],
    });
  };

  const removeWindow = (idx: number) => {
    const next = schedule.filter((_, i) => i !== idx);
    setDraft({ ...draft, schedule: next.length ? next : undefined });
  };

  const submit = async () => {
    setError('');
    const expiresAt = fromDatetimeLocal(expiryInput);
    const candidate: Grant = {
      ...draft,
      maxIntensity: Math.max(0, Math.min(100, Math.round(draft.maxIntensity))),
      maxDuration: Math.max(0, Number(draft.maxDuration) || 0),
      cooldown: Math.max(0, Number(draft.cooldown) || 0),
      schedule: schedule.length ? schedule : undefined,
      expiresAt,
    };
    const parsed = GrantSchema.safeParse(candidate);
    if (!parsed.success) {
      setError('Revisa los horarios (inicio y fin deben ser distintos) y la caducidad.');
      return;
    }
    setSaving(true);
    try {
      await onSave(parsed.data);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet title={member.name} onClose={onClose}>
      <p>{role(member)}</p>
      {member.kind === 'owner' ? (
        <p>
          {member.name} posee el espacio y tiene control completo sobre {device.name.toLowerCase()} sin tope propio.
        </p>
      ) : (
        <div class="grant-editor">
          <div class="subtle-label spaced">Modos</div>
          <label class="formrow">
            <span>Ver estado</span>
            <input
              type="checkbox"
              checked={draft.view}
              onChange={(e) => setDraft({ ...draft, view: e.currentTarget.checked })}
            />
          </label>
          <label class="formrow">
            <span>Vibración</span>
            <input
              type="checkbox"
              checked={draft.vibrate}
              onChange={(e) => setDraft({ ...draft, vibrate: e.currentTarget.checked })}
            />
          </label>
          <label class="formrow">
            <span>Sonido</span>
            <input
              type="checkbox"
              checked={draft.sound}
              onChange={(e) => setDraft({ ...draft, sound: e.currentTarget.checked })}
            />
          </label>
          <label class="formrow">
            <span>Electro</span>
            <input
              type="checkbox"
              checked={draft.shock}
              onChange={(e) => setDraft({ ...draft, shock: e.currentTarget.checked })}
            />
          </label>

          <div class="subtle-label spaced">Límites</div>
          <label class="formrow">
            <span>Intensidad máxima · {draft.maxIntensity} %</span>
            <input
              type="range"
              min={0}
              max={100}
              value={draft.maxIntensity}
              onInput={(e) => setDraft({ ...draft, maxIntensity: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="formrow">
            <span>Duración máxima (segundos)</span>
            <input
              class="num"
              type="number"
              min={0}
              max={300}
              step={1}
              value={draft.maxDuration}
              onInput={(e) => setDraft({ ...draft, maxDuration: Number(e.currentTarget.value) })}
            />
          </label>
          <label class="formrow">
            <span>Pausa entre comandos (segundos)</span>
            <input
              class="num"
              type="number"
              min={0}
              max={600}
              step={1}
              value={draft.cooldown}
              onInput={(e) => setDraft({ ...draft, cooldown: Number(e.currentTarget.value) })}
            />
          </label>

          <div class="subtle-label spaced">Funciones</div>
          <label class="formrow">
            <span>Participar en juegos</span>
            <input
              type="checkbox"
              checked={draft.games}
              onChange={(e) => setDraft({ ...draft, games: e.currentTarget.checked })}
            />
          </label>
          <label class="formrow">
            <span>Webhooks</span>
            <input
              type="checkbox"
              checked={draft.webhooks}
              onChange={(e) => setDraft({ ...draft, webhooks: e.currentTarget.checked })}
            />
          </label>

          <div class="subtle-label spaced">Caducidad (opcional)</div>
          <label class="formrow">
            <span>Caduca</span>
            <input
              type="datetime-local"
              value={expiryInput}
              onInput={(e) => setExpiryInput(e.currentTarget.value)}
            />
          </label>

          <div class="between spaced">
            <span class="subtle-label">Horario permitido (UTC)</span>
            <button type="button" class="plain small-btn" onClick={addWindow}>
              + Franja
            </button>
          </div>
          {schedule.length === 0 && <p class="sub">Sin restricción de horario.</p>}
          {schedule.map((w, idx) => (
            <div class="window-row" key={idx}>
              <select
                aria-label={`Día de franja ${idx + 1}`}
                value={w.day}
                onChange={(e) => updateWindow(idx, { day: Number(e.currentTarget.value) })}
              >
                {dayNames.map((label, day) => (
                  <option key={day} value={day}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="time"
                aria-label={`Inicio de franja ${idx + 1}`}
                value={w.start}
                onInput={(e) => updateWindow(idx, { start: e.currentTarget.value })}
              />
              <span>–</span>
              <input
                type="time"
                aria-label={`Fin de franja ${idx + 1}`}
                value={w.end}
                onInput={(e) => updateWindow(idx, { end: e.currentTarget.value })}
              />
              <button
                type="button"
                class="plain small-btn"
                aria-label={`Quitar franja ${idx + 1}`}
                onClick={() => removeWindow(idx)}
              >
                ×
              </button>
            </div>
          ))}

          {error && <p class="error">{error}</p>}
          <div class="actions">
            <button class="action" onClick={submit} disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar permisos'}
            </button>
            <button class="plain" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function InviteSheet({ api, device, onClose }: { api: ApiClient; device: Device; onClose: () => void }) {
  const [name, setName] = useState('');
  const [hours, setHours] = useState(4);
  const [result, setResult] = useState<Invitation | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  return (
    <Sheet title="Invitar" onClose={onClose}>
      {result ? (
        <>
          <p>Enlace de invitado. Caduca a las {shortTime(result.expiresAt)}. No necesita cuenta.</p>
          <input
            class="wide"
            readOnly
            value={result.url}
            aria-label="Enlace de invitación"
            onFocus={(e) => e.currentTarget.select()}
          />
          <div class="actions">
            <button
              class="action"
              onClick={async () => {
                await navigator.clipboard?.writeText(result.url).catch(() => {});
                setCopied(true);
              }}
            >
              {copied ? 'Copiado' : 'Copiar enlace'}
            </button>
            <button class="plain" onClick={onClose}>
              Cerrar
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            setError('');
            try {
              const expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
              // Every output mode starts OFF in a new invitation until the owner turns it on.
              const invitation = await api.inviteGuest(device.id, {
                name: name.trim(),
                grant: { ...EMPTY_MEMBER_GRANT, expiresAt },
                expiresAt,
              });
              setResult(invitation);
            } catch {
              setError('No se pudo crear la invitación.');
            }
          }}
        >
          <p>
            El enlace caduca solo y empieza con todos los modos apagados (solo ver). Podrás activar lo que quieras después.
          </p>
          <input
            class="wide"
            required
            maxLength={35}
            placeholder="Nombre"
            aria-label="Nombre de la persona invitada"
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <label class="formrow">
            Caduca en
            <select value={hours} onChange={(e) => setHours(Number(e.currentTarget.value))}>
              <option value={1}>1 hora</option>
              <option value={4}>4 horas</option>
              <option value={12}>12 horas</option>
              <option value={24}>1 día</option>
              <option value={72}>3 días</option>
            </select>
          </label>
          {error && <p class="error">{error}</p>}
          <button class="action spaced" type="submit">
            Crear enlace
          </button>
        </form>
      )}
    </Sheet>
  );
}
