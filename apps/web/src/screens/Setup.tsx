// The steps of a device that goes through an account: the account, its shocker and the name. For a device that is there
// already they add that way to it. A device is only made with the last tap, together with its link.
import { AccountSchema, RemoteIdSchema, type Account, type ConnectionView, type DriverKind, type ShockerOption } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { z } from 'zod';
import { ApiError, type ApiClient, type Device } from '../api/client';
import { explain } from '../api/errors';
import { leave, NewDevices, ownSpace } from '../api/made';
import { between } from '../cable/keys';
import { freeName, has } from '../cable/match';
import { CheckRow } from '../ui/check';
import { Field, NAMED } from '../ui/field';
import { listText, providerName } from '../ui/format';
import { printURL } from '../ui/ink';
import { t } from '../ui/language';
import { useHere } from '../ui/leave';
import { ANYWAY, Failure, Loading, Problem, UNCONFIRMED } from '../ui/notice';
import { Row } from '../ui/row';
import { type Back, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { storedJson } from '../ui/stored';
import { readMine } from './Cable';

/** What is already chosen. The step is in the address. */
const DraftSchema = z.object({
  /** The address of these steps. What was left in others is not for these. */
  base: z.string(),
  spaceId: z.string(),
  connectionId: z.string(),
  remoteId: z.string().optional(),
  /** What the account calls it. */
  name: z.string().optional(),
});
type Draft = z.infer<typeof DraftSchema>;

/** Survives a reload. It never holds a credential. */
const draftOf = (userId: string) => storedJson(`concurrent.setup.${userId}`, DraftSchema.nullable(), null);

/** What someone pasted, as the id the Worker expects. Null when it cannot be one. */
export function parseRemoteId(kind: DriverKind, pasted: string): string | null {
  const text = (/sharecode=([^&\s]+)/i.exec(pasted)?.[1] ?? pasted).trim();
  const id = kind === 'openshock' ? text.toLowerCase() : /^\d{1,10}$/.test(text) ? `shocker:${text}` : `share:${text}`;
  const valid = RemoteIdSchema.safeParse(id).success;
  return valid ? id : null;
}

/** With the devices, whether they are new, and whether somebody is still looking at the step that did it. */
export type Done = (devices: string[], made: boolean, here: () => boolean) => Promise<void>;
type Props = {
  api: ApiClient;
  userId: string;
  /** Where these steps are, as `devices/add/pishock/wifi`, and what comes after. */
  base: readonly string[];
  at: readonly string[];
  back: Back;
  title: string;
  kind: DriverKind;
  /** An OpenShock server of their own. */
  own: boolean;
  /** The one that gets this way. Without it, a new one does. */
  device?: Device | undefined;
  onDone: Done;
};

export function Setup({ api, userId, base, at, back, title, kind, own, device, onDone }: Props) {
  const here = base.join('/');
  const [draft, setDraftState] = useState(() => {
    const saved = draftOf(userId).read();
    return saved?.base === here ? saved : null;
  });
  const setDraft = (next: Draft | null) => (setDraftState(next), draftOf(userId).write(next));
  const made = useRef(new NewDevices(api)).current;
  // Leaving is not a reload: nothing of these steps stays.
  useEffect(() => () => draftOf(userId).write(null), []);
  const go = (...step: string[]) => (location.hash = hrefTo(...base, ...step));
  const step = at[0];
  /** An address whose step has nothing to go on with, as one that somebody kept. */
  const lost = (step === 'shocker' && !draft) || (step === 'name' && !draft?.remoteId);
  useEffect(() => void (lost && location.replace(hrefTo(...base))), [lost]);
  const above = { to: hrefTo(...base), label: title };

  if (draft && !lost && step === 'name')
    return (
      <Under class="setup" back={{ to: hrefTo(...base, 'shocker'), label: 'Shocker' }} title={t('Nombre', 'Name')}>
        <NameStep api={api} kind={kind} draft={draft} made={made} onDone={onDone} />
      </Under>
    );
  if (draft && !lost && step === 'shocker')
    return (
      <Under class="setup" back={above} title="Shocker">
        <ShockerStep
          key={draft.connectionId}
          api={api}
          kind={kind}
          draft={draft}
          device={device}
          onGone={() => (setDraft(null), location.replace(hrefTo(...base)))}
          onNew={({ remoteId, name }) => (setDraft({ ...draft, remoteId, name }), go('name'))}
          onDone={onDone}
        />
      </Under>
    );
  return (
    <Under class="setup" back={step === 'account' ? above : back} title={title}>
      <AccountStep
        key={step === 'account' ? 'new' : 'saved'}
        api={api}
        kind={kind}
        own={own}
        spaceId={device?.spaceId}
        writing={step === 'account'}
        onWrite={() => go('account')}
        onAccount={(spaceId, connectionId) => (setDraft({ base: here, spaceId, connectionId }), go('shocker'))}
      />
    </Under>
  );
}

type AccountProps = {
  api: ApiClient;
  kind: DriverKind;
  own: boolean;
  /** The space of the device, when there is one. */
  spaceId: string | undefined;
  /** Another account than the saved ones. */
  writing: boolean;
  onWrite: () => void;
  onAccount: (spaceId: string, connectionId: string) => void;
};
function AccountStep({ api, kind, own, spaceId: wanted, writing, onWrite, onAccount }: AccountProps) {
  const { toast } = useShell();
  const [saved, setSaved] = useState<{ spaceId: string | undefined; accounts: ConnectionView[]; devices: Device[] } | null>(null);
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const here = useHere();

  const load = async () => {
    setError('');
    try {
      const [{ actor, spaces }, devices] = await Promise.all([api.me(), api.devices()]);
      const spaceId = wanted ?? spaces.find((s) => s.ownerId === actor.id)?.id;
      const all = spaceId ? await api.connections(spaceId) : [];
      setSaved({ spaceId, devices, accounts: all.filter((c) => c.kind === kind && !c.hub && (c.server !== null) === own) });
    } catch (e) {
      setError(explain(e));
    }
  };
  useEffect(() => void load(), []);

  const submit = async (e: Event) => {
    e.preventDefault();
    const typed = address.trim();
    const account = AccountSchema.safeParse(
      kind === 'pishock' ? { kind, username, apiKey: secret } : { kind, apiToken: secret, ...(own && { server: typed.includes('://') ? typed : `https://${typed}` }) },
    );
    if (!account.success) return setError(problemOf(account.error, kind));
    setBusy(true);
    setError('');
    try {
      const spaceId = wanted ?? (await ownSpace(api));
      const { id } = await api.createConnection(spaceId, { label: labelOf(account.data), account: account.data });
      // It is saved, and whoever went somewhere else meanwhile stays there.
      if (here.current) onAccount(spaceId, id);
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };
  /** Nothing uses it, so nothing is disconnected. */
  const remove = async ({ id }: ConnectionView) => {
    setBusy(true);
    try {
      await api.deleteConnection(saved!.spaceId!, id);
      toast(t('Hecho', 'Done'));
    } catch (e) {
      toast(explain(e));
    }
    await load();
    setBusy(false);
  };

  if (!saved) return error ? <Problem text={error} run={load} /> : <Loading />;
  if (saved.accounts.length > 0 && !writing)
    return (
      <div class="rows">
        {saved.accounts.map((c) => {
          const names = saved.devices.filter((d) => c.deviceIds.includes(d.id)).map((d) => d.name);
          return (
            <Row
              key={c.id}
              title={c.server ? new URL(c.server).host : c.label}
              note={names.length ? listText(names) : t('Sin aparatos', 'No devices')}
              disabled={busy}
              onTap={() => onAccount(saved.spaceId!, c.id)}
              control={
                c.deviceIds.length === 0 && (
                  <button class="quiet" disabled={busy} onClick={() => void remove(c)} aria-label={t(`Quitar la cuenta ${c.label}`, `Remove the account ${c.label}`)}>
                    {t('Quitar', 'Remove')}
                  </button>
                )
              }
            />
          );
        })}
        <Row
          title={t('Otra cuenta', 'Another account')}
          end={
            <span class="arrow" aria-hidden="true">
              +
            </span>
          }
          onTap={onWrite}
        />
      </div>
    );
  return (
    <form onSubmit={submit} autoComplete="off">
      {own && (
        <Field
          label={t('Dirección del servidor', 'Server address')}
          required
          maxLength={2048}
          inputMode="url"
          autoCapitalize="none"
          spellcheck={false}
          placeholder="https://api.example.com"
          value={address}
          onInput={setAddress}
        />
      )}
      {kind === 'pishock' && <Field label={t('Usuario', 'Username')} required maxLength={256} autoCapitalize="none" spellcheck={false} value={username} onInput={setUsername} />}
      <Field label={kind === 'pishock' ? t('Clave de API', 'API key') : t('Token de API', 'API token')} secret required maxLength={1024} autoComplete="new-password" value={secret} onInput={setSecret}>
        <small>
          {kind === 'pishock' ? (
            <Out href="https://login.pishock.com/account">PiShock · API Keys</Out>
          ) : (
            <>
              {!own && (
                <>
                  <Out href="https://openshock.app/settings/api-tokens">OpenShock · API Tokens</Out>
                  {' · '}
                </>
              )}
              {t('Permiso', 'Permission')} <b>shockers.use</b>
            </>
          )}
        </small>
      </Field>
      <Failure text={error} />
      <button class="action big" type="submit" disabled={busy}>
        {busy ? t('Guardando…', 'Saving…') : t('Conectar', 'Connect')}
      </button>
    </form>
  );
}

function problemOf(error: z.ZodError, kind: DriverKind) {
  if (error.issues.some(({ path }) => path[0] === 'server')) return t('Esa dirección no vale. Necesita https y un dominio.', 'That address cannot be used. It needs https and a domain.');
  return kind === 'pishock' ? t('Escribe tu usuario y la clave.', 'Enter your username and the key.') : t('Pega el token.', 'Paste the token.');
}
const labelOf = (account: Account) =>
  account.kind === 'pishock' ? `PiShock · ${account.username}`.slice(0, 128) : account.server ? new URL(account.server).host.slice(0, 128) : 'OpenShock';

function Out({ href, children }: { href: string; children: ComponentChildren }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

const PROBLEM = {
  paused: (provider: string) => t(`En pausa en ${provider}. Reactívalo allí.`, `Paused in ${provider}. Resume it there.`),
  old_firmware: (provider: string) => t(`Su hub necesita el firmware V3. Actualízalo en ${provider}.`, `Its hub needs V3 firmware. Update it in ${provider}.`),
} as const;
const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404;

/** One of the account, or one that somebody typed, which the account may not list. */
type Picked = Pick<ShockerOption, 'remoteId' | 'number'> & { name?: string };
/** The number in a PiShock id that somebody typed. */
const typedNumber = (remoteId: string) => {
  const number = /^shocker:(\d+)$/.exec(remoteId)?.[1];
  return number === undefined ? null : Number(number);
};

type ShockerProps = {
  api: ApiClient;
  kind: DriverKind;
  draft: Draft;
  device: Device | undefined;
  /** The account is not there any more, or its details are wrong. */
  onGone: () => void;
  onNew: (one: Picked) => void;
  onDone: Props['onDone'];
};
function ShockerStep({ api, kind, draft: { spaceId, connectionId }, device, onGone, onNew, onDone }: ShockerProps) {
  const provider = providerName[kind];
  const [list, setList] = useState<ShockerOption[] | null>(null);
  /** The devices of this person, and the number of the shocker of each. */
  const [mine, setMine] = useState<Array<{ device: Device; number: number | null }> | null>(null);
  const [listError, setListError] = useState('');
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** The link that is waiting for a yes because the device did not confirm its stop. */
  const [unconfirmed, setUnconfirmed] = useState<{ remoteId: string; to: string } | null>(null);
  const [marked, mark] = useState<string | null>(null);
  const here = useHere();

  const load = async () => {
    setList(null);
    setListError('');
    try {
      const listed = api.shockers(spaceId, connectionId);
      // Without the account a number can still be typed, and that needs these.
      const [{ devices, radios }] = await Promise.all([readMine(api), listed.catch(() => {})]);
      setMine(devices.filter((d) => d.kind === kind).map((d) => ({ device: d, number: radios[d.id]?.shocker ?? d.shocker })));
      setList(await listed);
    } catch (e) {
      if (!isMissing(e)) setListError(explain(e));
      else if (here.current) onGone();
    }
  };
  useEffect(() => void load(), []);

  const rewrite = async () => {
    try {
      // Wrong details are of no use to anyone, but an account that another device uses is not ours to delete.
      const account = (await api.connections(spaceId)).find((c) => c.id === connectionId);
      if (account?.deviceIds.length === 0) await api.deleteConnection(spaceId, connectionId);
    } catch {
      /* It stays in the list of accounts, where it can be removed. */
    }
    if (here.current) onGone();
  };

  const link = async (remoteId: string, to: string, force = false) => {
    setBusy(true);
    setError('');
    setUnconfirmed(null);
    try {
      await api.linkDevice(to, { connectionId, remoteId }, force);
      // It has the shocker of the account from here on.
      between.write(to, null);
      await onDone([to], false, () => here.current);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stop_unconfirmed') setUnconfirmed({ remoteId, to });
      else setError(explain(e));
      setBusy(false);
    }
  };
  /** The other devices of this person that have the same shocker. */
  const sameAs = (number: number | null) => (number === null ? [] : (mine ?? []).filter((one) => one.number === number && one.device.id !== device?.id).map((one) => one.device));
  /** Those that only have it on USB, which get this way instead of another device being made. */
  const waiting = (number: number | null) => (device ? [] : sameAs(number).filter((d) => !has(d, 'wifi') && d.spaceId === spaceId));
  /** The device that gets this shocker. Without one a new one is made, unless it is `taken`: two devices must not have the same. */
  const fateOf = ({ number }: Picked) => {
    const [only, ...more] = waiting(number);
    if (only && !more.length) return { to: only, taken: [] };
    const taken = sameAs(number);
    return { to: taken.length ? undefined : device, taken };
  };
  const pick = (one: Picked) => {
    const { to, taken } = fateOf(one);
    if (taken.length) return;
    if (to) void link(one.remoteId, to.id);
    else onNew(one);
  };

  /** The number that the USB of the device has. Another one takes that USB away, and so does one that nobody says. */
  const number = device ? (mine?.find((one) => one.device.id === device.id)?.number ?? null) : null;
  const usb = device && has(device, 'usb');
  const losesUsb = (one: Picked) => !!usb && (one.number === null || one.number !== number) && t(`Quita el USB de ${device.name}`, `Removes the USB of ${device.name}`);
  const matching = list?.filter((s) => number !== null && s.number === number && !s.problem && !fateOf(s).taken.length) ?? [];
  const chosen = marked ?? (matching.length === 1 ? matching[0]!.remoteId : null);
  const about = (s: ShockerOption) => (s.problem ? PROBLEM[s.problem](provider) : s.shared ? t('Compartido contigo', 'Shared with you') : t('Tuyo', 'Yours'));

  const remoteId = parseRemoteId(kind, manual);
  /** The one that is typed by hand, and what the list would say of it. */
  const typed: Picked | null = remoteId === null ? null : (list?.find((s) => s.remoteId === remoteId) ?? { remoteId, number: typedNumber(remoteId) });
  const fate = typed && fateOf(typed);
  const typedNote = fate && (fate.taken.length ? isAlready(fate.taken) : device ? losesUsb(typed) : fate.to && `${fate.to.name} · USB`);

  return (
    <>
      {listError ? (
        <Problem text={listError} run={load}>
          <button class="plain" onClick={rewrite}>
            {t('Corregir los datos', 'Fix the details')}
          </button>
        </Problem>
      ) : !list ? (
        <Loading text={t(`Buscando en ${provider}…`, `Looking in ${provider}…`)} />
      ) : list.length === 0 ? (
        <Problem text={t(`Esta cuenta de ${provider} no tiene aparatos.`, `This ${provider} account has no devices.`)} run={load} />
      ) : device ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const one = list.find((s) => s.remoteId === chosen);
            if (one) pick(one);
          }}
        >
          <div role="radiogroup" aria-labelledby="under-title">
            {list.map((s) => {
              const { taken } = fateOf(s);
              const notes = s.problem ? [about(s)] : taken.length ? [isAlready(taken)] : [about(s), losesUsb(s), usb && matching.includes(s) && 'USB'];
              return (
                <CheckRow
                  key={s.remoteId}
                  one="shocker"
                  name={s.name}
                  note={notes.filter(Boolean).join(' · ')}
                  required
                  disabled={busy || s.problem !== null || taken.length > 0}
                  checked={chosen === s.remoteId}
                  onChange={() => mark(s.remoteId)}
                />
              );
            })}
          </div>
          <button class="action big" type="submit" disabled={busy || !chosen}>
            {t('Conectar', 'Connect')}
          </button>
        </form>
      ) : (
        <div class="rows">
          {list.flatMap((s) => {
            const same = sameAs(s.number), free = waiting(s.number);
            // Between two with the same shocker, only the person knows.
            return (free.length ? free : [null]).map((to) => (
              <Row
                key={`${s.remoteId}/${to?.id}`}
                lead={<img class="mini" src={printURL()} alt="" />}
                title={s.name}
                note={s.problem ? about(s) : to ? `${to.name} · USB` : same.length ? isAlready(same) : about(s)}
                opens
                disabled={busy || s.problem !== null || (!to && same.length > 0)}
                onTap={() => (to ? void link(s.remoteId, to.id) : pick(s))}
              />
            ));
          })}
        </div>
      )}
      {list?.some((s) => s.problem) && (
        <button class="quiet" onClick={load}>
          {t('Comprobar otra vez', 'Check again')}
        </button>
      )}
      {unconfirmed && <Problem text={UNCONFIRMED} label={ANYWAY} danger busy={busy} run={() => void link(unconfirmed.remoteId, unconfirmed.to, true)} />}
      <Failure text={error} />
      {mine && (list || listError) && (
        <details class="by-hand">
          <summary>{kind === 'pishock' ? t('Tengo un código para compartir', 'I have a share code') : t('Tengo su identificador', 'I have its ID')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (typed) pick(typed);
              else setError(kind === 'pishock' ? t('Ese código de PiShock no es válido.', 'That PiShock code is not valid.') : t('Ese identificador de OpenShock no es válido.', 'That OpenShock ID is not valid.'));
            }}
          >
            <Field
              label={kind === 'pishock' ? t('Código o número del aparato', 'Share code or device number') : t('Identificador del aparato', 'Device ID')}
              required
              autoCapitalize="none"
              spellcheck={false}
              placeholder={kind === 'pishock' ? '' : '1111…-2222-…'}
              value={manual}
              onInput={setManual}
            >
              <small role="status">{typedNote}</small>
            </Field>
            <button class="plain" type="submit" disabled={busy || !!fate?.taken.length}>
              {t('Usar este', 'Use this one')}
            </button>
          </form>
        </details>
      )}
    </>
  );
}
const isAlready = (same: readonly Device[]) => t(`Ya es ${listText(same.map((d) => d.name))}`, `Already ${listText(same.map((d) => d.name))}`);

/** Only this makes the device. When its link fails it waits for the next try, and goes away when somebody leaves. */
function NameStep({ api, kind, draft, made, onDone }: { api: ApiClient; kind: DriverKind; draft: Draft; made: NewDevices; onDone: Props['onDone'] }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const suggest = async () => {
    const usual = (draft.name ?? '').trim().slice(0, 36) || t('Collar', 'Collar');
    const devices = await api.devices().catch(() => []);
    setName((typed) => typed ?? freeName(devices.filter((d) => d.owner).map((d) => d.name), usual));
  };
  const here = useHere();
  const running = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    void suggest();
    return () => leave(running.current.then(() => made.undo()));
  }, []);
  const add = async (called: string) => {
    setBusy(true);
    setError('');
    try {
      const id = await made.make('shocker', { name: called, kind });
      if (!here.current) return;
      await api.linkDevice(id, { connectionId: draft.connectionId, remoteId: draft.remoteId! });
      made.keep('shocker');
      await onDone([id], true, () => here.current);
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };
  const submit = (e: Event) => {
    e.preventDefault();
    if (name?.trim()) running.current = add(name.trim());
  };
  return (
    <form onSubmit={submit}>
      <Field {...NAMED} aria-labelledby="under-title" disabled={name === null} value={name ?? ''} onInput={setName} />
      <Failure text={error} />
      <button class="action big" type="submit" disabled={busy || name === null}>
        {busy ? t('Conectando…', 'Connecting…') : t('Añadir', 'Add')}
      </button>
    </form>
  );
}
