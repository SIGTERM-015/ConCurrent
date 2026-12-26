// From nothing to a linked device: its name, its brand, the account, the shocker. The same steps add another
// device later and link one that has no account.
import { AccountSchema, DeviceSchema, RemoteIdSchema, type Account, type ConnectionView, type DriverKind, type ShockerOption } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { z } from 'zod';
import { ApiError, type ApiClient } from '../api/client';
import { explain } from '../api/errors';
import { providerName } from '../ui/format';
import { printURL } from '../ui/ink';

/** What is already decided. The step is whatever comes first among the things still missing. */
const DraftSchema = z.object({
  name: z.string().optional(),
  kind: DeviceSchema.shape.kind.optional(),
  spaceId: z.string().optional(),
  connectionId: z.string().optional(),
  /** Set when the device already exists and only its link is missing. */
  deviceId: z.string().optional(),
});
export type Draft = z.infer<typeof DraftSchema>;

const storeKey = (userId: string) => `concurrent.setup.${userId}`;
/** Survives a reload. It never holds a credential. */
export const draftStore = {
  read(userId: string): Draft | null {
    try {
      return DraftSchema.nullable().catch(null).parse(JSON.parse(localStorage.getItem(storeKey(userId)) ?? 'null'));
    } catch {
      return null;
    }
  },
  write(userId: string, draft: Draft | null) {
    try {
      if (draft) localStorage.setItem(storeKey(userId), JSON.stringify(draft));
      else localStorage.removeItem(storeKey(userId));
    } catch {
      /* Private mode: the steps still work, they just do not survive a reload. */
    }
  },
};

/** What someone pasted, as the id the Worker expects. Null when it cannot be one. */
export function parseRemoteId(kind: DriverKind, pasted: string): string | null {
  const text = (/sharecode=([^&\s]+)/i.exec(pasted)?.[1] ?? pasted).trim();
  const id = kind === 'openshock' ? text.toLowerCase() : /^\d{1,10}$/.test(text) ? `shocker:${text}` : `share:${text}`;
  const valid = RemoteIdSchema.safeParse(id).success;
  return valid ? id : null;
}

type StepProps = { api: ApiClient; draft: Draft; onDraft: (d: Draft) => void };

export function Setup({
  api,
  draft,
  first,
  onDraft,
  onLeave,
  onDone,
}: StepProps & { first: boolean; onLeave?: () => void; onDone: (deviceId: string) => Promise<void> }) {
  const step = !draft.name ? 0 : !draft.kind ? 1 : !draft.connectionId ? 2 : 3;
  const back: Array<Draft | null> = [
    null,
    {},
    draft.deviceId ? null : { name: draft.name },
    { ...draft, connectionId: undefined },
  ];
  const previous = back[step];
  return (
    <section class="side setup" aria-labelledby="setup-title">
      <div class="folio">
        {draft.deviceId ? `Vincular ${draft.name}` : first ? 'Primera vez' : 'Otro aparato'}
        {!draft.deviceId && ` · ${step + 1} de 4`}
      </div>
      {step === 0 ? (
        <NameStep draft={draft} onDraft={onDraft} />
      ) : step === 1 ? (
        <BrandStep draft={draft} onDraft={onDraft} />
      ) : step === 2 ? (
        <AccountStep key={draft.kind} api={api} draft={draft} onDraft={onDraft} />
      ) : (
        <ShockerStep key={draft.connectionId} api={api} draft={draft} onDraft={onDraft} onDone={onDone} />
      )}
      {(previous || onLeave) && (
        <div class="setup-foot">
          {previous && (
            <button class="quiet" onClick={() => onDraft(previous)}>
              Atrás
            </button>
          )}
          {onLeave && (
            <button class="quiet" onClick={onLeave}>
              Dejarlo para luego
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Title({ children }: { children: ComponentChildren }) {
  return <h1 id="setup-title">{children}</h1>;
}

function NameStep({ draft, onDraft }: Omit<StepProps, 'api'>) {
  const [name, setName] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onDraft({ ...draft, name: name.trim() });
      }}
    >
      <img class="setup-print" src={printURL()} alt="" />
      <Title>
        ¿Cómo lo <i>llamas</i>?
      </Title>
      <p class="intro">Un nombre para tu aparato. Lo verá quien invites.</p>
      <input
        class="ink-input"
        required
        maxLength={40}
        placeholder="Collar"
        aria-label="Nombre del aparato"
        autoComplete="off"
        value={name}
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <button class="action big" type="submit">
        Seguir
      </button>
    </form>
  );
}

function BrandStep({ draft, onDraft }: Omit<StepProps, 'api'>) {
  const row = (kind: DriverKind, note: string) => (
    <button class="row" onClick={() => onDraft({ ...draft, kind })}>
      <span class="text">
        <strong>{providerName[kind]}</strong>
        <small>{note}</small>
      </span>
      <span class="arrow" aria-hidden="true">
        ↗
      </span>
    </button>
  );
  return (
    <>
      <Title>
        ¿Qué <i>marca</i> es?
      </Title>
      <div class="rows">
        {row('pishock', 'El hub necesita el firmware V3.')}
        {row('openshock', 'Tuyo, o compartido contigo.')}
      </div>
    </>
  );
}

const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404;

function AccountStep({ api, draft, onDraft }: StepProps) {
  const kind = draft.kind!;
  const [saved, setSaved] = useState<{ spaceId: string | undefined; accounts: ConnectionView[] } | null>(null);
  const [writing, setWriting] = useState(false);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  /** The space of the device, or else the first of this person, if they have one yet. */
  const findSpace = async () => {
    const { actor, spaces } = await api.me();
    const mine = spaces.filter((s) => s.ownerId === actor.id);
    return (mine.find((s) => s.id === draft.spaceId) ?? mine[0])?.id;
  };
  const load = async () => {
    setError('');
    try {
      const spaceId = await findSpace();
      const all = spaceId ? await api.connections(spaceId) : [];
      setSaved({ spaceId, accounts: all.filter((c) => c.kind === kind) });
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);

  const submit = async (e: Event) => {
    e.preventDefault();
    const account = AccountSchema.safeParse(
      kind === 'pishock' ? { kind, username, apiKey: secret } : { kind, apiToken: secret },
    );
    if (!account.success) return setError(kind === 'pishock' ? 'Escribe tu usuario y la clave.' : 'Pega el token.');
    setBusy(true);
    setError('');
    try {
      // Asked again, so a second try after a lost answer does not make a second space.
      const spaceId = (await findSpace()) ?? (await api.createSpace('Mi espacio')).id;
      const { id } = await api.createConnection(spaceId, { label: labelOf(account.data), account: account.data });
      onDraft({ ...draft, spaceId, connectionId: id });
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };

  const title = (
    <Title>
      Tu cuenta de <i>{providerName[kind]}</i>
    </Title>
  );
  if (!saved)
    return (
      <>
        {title}
        {error ? <Problem text={error} retry={load} /> : <p class="intro">Un momento…</p>}
      </>
    );
  if (saved.accounts.length > 0 && !writing)
    return (
      <>
        {title}
        <div class="rows">
          {saved.accounts.map((c) => (
            <button class="row" key={c.id} onClick={() => onDraft({ ...draft, spaceId: saved.spaceId, connectionId: c.id })}>
              <span class="text">
                <strong>{c.label}</strong>
                <small>Ya guardada</small>
              </span>
              <span class="arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          ))}
          <button class="row" onClick={() => setWriting(true)}>
            <span class="text">
              <strong>
                <i>Otra cuenta</i>
              </strong>
            </span>
            <span class="arrow" aria-hidden="true">
              +
            </span>
          </button>
        </div>
      </>
    );
  return (
    <form onSubmit={submit} autoComplete="off">
      {title}
      {kind === 'pishock' ? (
        <>
          <label class="ink-field">
            <span>Usuario</span>
            <input
              class="ink-input"
              required
              maxLength={256}
              autoComplete="off"
              autoCapitalize="none"
              spellcheck={false}
              value={username}
              onInput={(e) => setUsername(e.currentTarget.value)}
            />
            <small>El nombre con el que entras en PiShock.</small>
          </label>
          <label class="ink-field">
            <span>Clave de API</span>
            <Secret value={secret} onInput={setSecret} />
            <small>
              Se crea en <Out href="https://login.pishock.com/account">tu cuenta de PiShock</Out>, en «API Keys».
            </small>
          </label>
        </>
      ) : (
        <label class="ink-field">
          <span>Token de API</span>
          <Secret value={secret} onInput={setSecret} />
          <small>
            Se crea en <Out href="https://openshock.app/settings/api-tokens">los ajustes de OpenShock</Out>. Dale solo el permiso{' '}
            <b>shockers.use</b> y no lo pongas en pausa.
          </small>
        </label>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <button class="action big" type="submit" disabled={busy}>
        {busy ? 'Guardando…' : 'Conectar'}
      </button>
      <p class="sub">Se guarda cifrado. No volverás a verlo aquí.</p>
    </form>
  );
}

const labelOf = (account: Account) =>
  account.kind === 'pishock' ? `PiShock de ${account.username}`.slice(0, 128) : 'OpenShock';

function Secret({ value, onInput }: { value: string; onInput: (v: string) => void }) {
  return (
    <input
      class="ink-input"
      type="password"
      required
      maxLength={1024}
      autoComplete="new-password"
      value={value}
      onInput={(e) => onInput(e.currentTarget.value)}
    />
  );
}

function Out({ href, children }: { href: string; children: ComponentChildren }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Problem({ text, retry, children }: { text: string; retry: () => void; children?: ComponentChildren }) {
  return (
    <div class="problem" role="alert">
      <p>{text}</p>
      <div class="actions">
        <button class="action" onClick={retry}>
          Reintentar
        </button>
        {children}
      </div>
    </div>
  );
}

const PROBLEM = {
  paused: (provider: string) => `En pausa en ${provider}. Reactívalo allí.`,
  old_firmware: (provider: string) => `Su hub necesita el firmware V3. Actualízalo en ${provider}.`,
} as const;

function ShockerStep({ api, draft, onDraft, onDone }: StepProps & { onDone: (deviceId: string) => Promise<void> }) {
  const { name, connectionId } = draft as Required<Draft>;
  const spaceId = draft.spaceId!;
  const kind = draft.kind!;
  const provider = providerName[kind];
  const [list, setList] = useState<ShockerOption[] | null>(null);
  const [listError, setListError] = useState('');
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** The link that is waiting for a yes because the device did not confirm its stop. */
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);

  const load = async () => {
    setList(null);
    setListError('');
    try {
      setList(await api.shockers(spaceId, connectionId));
    } catch (e) {
      if (isMissing(e)) onDraft({ ...draft, connectionId: undefined });
      else setListError(explain(e));
    }
  };
  useEffect(() => void load(), []);

  const rewrite = async () => {
    try {
      // Wrong details are of no use to anyone, but an account that another device uses is not ours to delete.
      const account = (await api.connections(spaceId)).find((c) => c.id === connectionId);
      if (account?.deviceIds.length === 0) await api.deleteConnection(spaceId, connectionId);
    } catch {
      /* It stays in Conexiones, where it can be removed. */
    }
    onDraft({ ...draft, connectionId: undefined });
  };

  const choose = async (remoteId: string, force = false) => {
    setBusy(true);
    setError('');
    try {
      let { deviceId } = draft;
      if (!deviceId) {
        deviceId = (await api.createDevice(spaceId, { name, kind })).id;
        // From here on only the link is missing, also after a reload.
        onDraft({ ...draft, deviceId });
      }
      await api.linkDevice(deviceId, { connectionId, remoteId }, force);
      await onDone(deviceId);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stop_unconfirmed') setUnconfirmed(remoteId);
      else if (isMissing(e)) onDraft({ name, kind, spaceId, connectionId });
      else setError(explain(e));
      setBusy(false);
    }
  };

  return (
    <>
      <Title>
        ¿Cuál <i>es</i>?
      </Title>
      {listError ? (
        <Problem text={listError} retry={load}>
          <button class="plain" onClick={rewrite}>
            Corregir los datos
          </button>
        </Problem>
      ) : !list ? (
        <p class="intro">Preguntando a {provider}…</p>
      ) : list.length === 0 ? (
        <Problem text={`Esta cuenta de ${provider} no tiene ningún aparato todavía.`} retry={load} />
      ) : (
        <div class="rows">
          {list.map((s) => (
            <button class="row" key={s.remoteId} disabled={busy || s.problem !== null} onClick={() => choose(s.remoteId)}>
              <img class="mini" src={printURL()} alt="" />
              <span class="text">
                <strong>{s.name}</strong>
                <small>{s.problem ? PROBLEM[s.problem](provider) : s.shared ? 'Compartido contigo' : 'Tuyo'}</small>
              </span>
              <span class="arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          ))}
          {list.some((s) => s.problem) && (
            <button class="quiet" onClick={load}>
              Volver a mirar
            </button>
          )}
        </div>
      )}
      {unconfirmed && (
        <div class="problem" role="alert">
          <p>El aparato de antes no ha confirmado que haya parado. Apágalo o quítalo antes de seguir.</p>
          <div class="actions">
            <button class="action danger" disabled={busy} onClick={() => choose(unconfirmed, true)}>
              Vincular de todas formas
            </button>
          </div>
        </div>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {(list || listError) && (
        <details class="by-hand">
          <summary>{kind === 'pishock' ? 'Tengo un código para compartir' : 'Tengo su identificador'}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const remoteId = parseRemoteId(kind, manual);
              if (remoteId) void choose(remoteId);
              else setError(kind === 'pishock' ? 'Eso no parece un código de PiShock.' : 'Eso no parece un identificador de OpenShock.');
            }}
          >
            <label class="ink-field">
              <span>{kind === 'pishock' ? 'Código o número del aparato' : 'Identificador del aparato'}</span>
              <input
                class="ink-input"
                required
                autoComplete="off"
                autoCapitalize="none"
                spellcheck={false}
                value={manual}
                onInput={(e) => setManual(e.currentTarget.value)}
              />
              <small>
                {kind === 'pishock'
                  ? 'El código lo crea quien tiene el aparato, desde PiShock.'
                  : 'Una clave larga con guiones, como 1111…-2222-….'}
              </small>
            </label>
            <button class="plain" type="submit" disabled={busy}>
              Usar este
            </button>
          </form>
        </details>
      )}
    </>
  );
}
