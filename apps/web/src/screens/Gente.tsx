import { useEffect, useState } from 'preact/hooks';
import type { ApiClient, Device, Grant, Invitation, Member } from '../api/client';
import { shortTime } from '../ui/format';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';

const GRANT_LABELS: ReadonlyArray<readonly [keyof Grant, string]> = [
  ['view', 'Ver estado'],
  ['vibrate', 'Usar vibración'],
  ['games', 'Participar en juegos'],
];

function role(m: Member) {
  if (m.kind === 'owner') return 'Lleva el dispositivo';
  if (m.kind === 'guest') return m.expiresAt ? `Invitado hasta las ${shortTime(m.expiresAt)}` : 'Invitado';
  return 'Acceso permanente';
}

export function Gente({ api, device, toast }: { api: ApiClient; device: Device; toast: (t: string) => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [open, setOpen] = useState<Member | 'invite' | null>(null);
  const reload = () => api.members(device.id).then(setMembers, () => setMembers([]));
  useEffect(() => {
    void reload();
  }, [device.id]);
  const owner = device.owner.name;

  return (
    <section class="side" aria-labelledby="gente-title">
      <div class="folio">Sesión compartida</div>
      <h1 id="gente-title">Gente</h1>
      <p class="intro">
        Quién tiene acceso al dispositivo de {owner}, y qué puede hacer con él.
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
              <small>{role(m)}</small>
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
            } catch {
              toast('No se pudieron guardar los permisos');
            }
            setOpen(null);
          }}
        />
      )}
    </section>
  );
}

function MemberSheet({ member, device, onClose, onSave }: { member: Member; device: Device; onClose: () => void; onSave: (g: Grant) => void }) {
  const [draft, setDraft] = useState(member.grant);
  return (
    <Sheet title={member.name} onClose={onClose}>
      <p>{role(member)}</p>
      {member.kind === 'owner' ? (
        <p>
          {member.name} fija el nivel acordado y el tope. Partida al {device.start} % · Tope del {device.cap} %.
        </p>
      ) : (
        <>
          {GRANT_LABELS.map(([key, label]) => (
            <label class="formrow" key={key}>
              {label}
              <input type="checkbox" checked={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.currentTarget.checked })} />
            </label>
          ))}
          <button class="action spaced" onClick={() => onSave(draft)}>
            Guardar permisos
          </button>
        </>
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
          <input class="wide" readOnly value={result.url} aria-label="Enlace de invitación" onFocus={(e) => e.currentTarget.select()} />
          <button
            class="action spaced"
            onClick={async () => {
              await navigator.clipboard?.writeText(result.url).catch(() => {});
              setCopied(true);
            }}
          >
            {copied ? 'Copiado' : 'Copiar enlace'}
          </button>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            try {
              setResult(await api.invite(device.id, name.trim(), hours));
            } catch {
              setError('No se pudo crear la invitación.');
            }
          }}
        >
          <p>Un enlace caduca solo. Empieza con permiso para ver; tú decides el resto.</p>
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
              <option value={24}>1 día</option>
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
