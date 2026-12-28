import type { InvitationPreview } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device, type DeviceChange } from './api/client';
import { explain, unreachable } from './api/errors';
import type { Auth } from './auth';
import type { Haptic } from './control/gesture';
import { endNotice, noticeUndecided, offlineLink, permission, refuseNotice, renewNotice, startNotice } from './control/notice';
import { canTake, forget, given, leaveOut, needsHomeScreen, renewTaking, take, takingOf, type Taking } from './control/told';
import { findUpdate, postpone, postponed, type Update } from './control/update';
import { ControlSession, type ControlState } from './control/session';
import { Bloqueadas } from './screens/Bloqueadas';
import { Bienvenida, CodeForm, CodeSheet } from './screens/Bienvenida';
import { Aparatos } from './screens/Aparatos';
import { Compartido } from './screens/Compartido';
import { Control } from './screens/Control';
import { later, Puesto } from './screens/Puesto';
import { Cuenta } from './screens/Cuenta';
import { Acceso, summary } from './screens/Acceso';
import { LegalLinks } from './screens/Legal';
import { Avanzado } from './screens/Avanzado';
import { draftStore, Setup, type Draft } from './screens/Setup';
import { Brand, Icon } from './ui/icons';
import { listText, pageLabel, untilTime } from './ui/format';
import { language, LANGUAGES, setLanguage, t } from './ui/language';
import { ConfirmSheet } from './ui/sheet';
import { ShellContext, StopFailed, Toast } from './ui/shell';
import { SkyBanner } from './ui/sky';

const PAGES = ['Control', 'Acceso', 'Aparatos'] as const;
type Page = (typeof PAGES)[number];

/** Pages live in the hash so a static host never needs to know them, and /g/<code> keeps its path. */
function pageInHash(): Page | undefined {
  const name = location.hash.replace(/^#\/?/, '').toLowerCase();
  return PAGES.find((p) => p.toLowerCase() === name);
}

const buzz = (p: Haptic) => navigator.vibrate?.(p);

/** Everything about a device that changes what its control may do. The way to it does not. */
const accessKey = ({ online: _, paused: __, pausedUntil: ___, lastUse: ____, cable: _____, shocker: ______, ...rest }: Device) => JSON.stringify(rest);

const CHOSEN_KEY = 'concurrent-aparatos';
function savedChoice(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CHOSEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const OFFLINE = t('Modo offline', 'Offline mode');

/** The connection to PiShock closes after 30 s without use. */
const WARM_MS = 20_000;

/** Keeps a session linked while the page is in use. */
function attach(session: ControlSession, onState: (state: ControlState) => void) {
  const off = session.subscribe(onState);
  session.connect();
  const release = () => session.release();
  const visibility = () => (document.hidden ? session.release() : (session.warm(), session.wake()));
  const wake = () => session.wake();
  // While it is worn, out of view too: a phone or a router drops a connection that says nothing.
  const warm = setInterval(() => (document.hidden && !session.device.worn) || session.warm(), WARM_MS);
  // The network has nothing to do with a hub on a cable.
  const lose = () => window.concurrentHub || session.lose();
  // Every way of leaving, hiding or turning the screen lifts the finger.
  const leaving = ['blur', 'pagehide', 'hashchange', 'resize', 'orientationchange'] as const;
  for (const event of leaving) addEventListener(event, release);
  document.addEventListener('visibilitychange', visibility);
  addEventListener('pageshow', wake);
  addEventListener('online', wake);
  addEventListener('offline', lose);
  return () => {
    clearInterval(warm);
    for (const event of leaving) removeEventListener(event, release);
    document.removeEventListener('visibilitychange', visibility);
    removeEventListener('pageshow', wake);
    removeEventListener('online', wake);
    removeEventListener('offline', lose);
    off();
    session.close();
  };
}

/** `joined` is the device of an invitation that was just accepted: the first thing to show. */
export function App({ api, auth, joined }: { api: ApiClient; auth: Auth; joined?: string }) {
  const [asked, setAsked] = useState<Page>(() => pageInHash() ?? 'Control');
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  /** The devices in use. The first leads and the screens are about it, the others go along with the print. */
  const [chosen, setChosen] = useState<string[]>(savedChoice);
  const [userId, setUserId] = useState<string | null>(null);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [live, setLive] = useState<ControlState | null>(null);
  const [sheet, setSheet] = useState<'account' | 'delete' | 'invited' | 'worn' | 'blocked' | null>(null);
  const [message, setMessage] = useState('');
  const [update, setUpdate] = useState<Update | null>(null);
  const [hidden, setHidden] = useState(false);
  /** Whether this person takes notifications here. */
  const [taking, setTaking] = useState<Taking>(null);
  const [allowed, setAllowed] = useState(permission);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    const look = () => setAllowed(permission());
    void navigator.permissions?.query({ name: 'notifications' }).then((found) => (status = found).addEventListener('change', look), console.error);
    return () => status?.removeEventListener('change', look);
  }, []);
  /** What this phone keeps of the notification is not state. */
  const [, noticeChanged] = useState({});
  useEffect(() => void findUpdate().then(setUpdate, console.error), []);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const toast = (text: string) => {
    setMessage(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setMessage(''), 2600);
  };

  /** Reads begun, and the newest one shown. A slow answer must not undo a newer one. */
  const reads = useRef({ begun: 0, shown: 0 });
  const load = async (select?: string) => {
    const turn = ++reads.current.begun;
    try {
      const [me, list] = await Promise.all([api.me(), api.devices()]);
      const old = turn < reads.current.shown;
      if (!old) reads.current.shown = turn;
      setLoadError(null);
      setUserId(me.actor.kind === 'member' ? me.actor.id : null);
      if (me.actor.kind === 'member' && devices === null && !joined) setDraftState(draftStore.read(me.actor.id));
      if (!old) setDevices(list);
      setChosen((ids) => {
        const here = old ? ids : ids.filter((id) => list.some((d) => d.id === id));
        if (select && !here.includes(select) && list.some((d) => d.id === select)) return [select];
        return here.length ? here : list.slice(0, 1).map((d) => d.id);
      });
      return true;
    } catch (error) {
      if (turn < reads.current.shown) return false;
      // A bad moment on the network must not take the control away. Lost access must.
      if (devices === null || (error instanceof ApiError && error.status === 401)) setLoadError(error);
      return false;
    }
  };
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => void load(joined), [api]);
  // A locked phone may miss that something changed, or hear it and have no network to read it.
  useEffect(() => {
    const look = () => document.hidden || void reload.current();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  const setDraft = (next: Draft | null) => {
    setDraftState(next);
    if (userId) draftStore.write(userId, next);
  };

  const choose = (ids: string[]) => {
    setChosen(ids);
    try {
      localStorage.setItem(CHOSEN_KEY, JSON.stringify(ids));
    } catch {
      /* It lasts as long as the page. */
    }
  };

  const [device = null, ...along] = chosen.flatMap((id) => devices?.find((d) => d.id === id) ?? []);
  const key = device && accessKey(device);
  const session = useMemo(
    () => (device ? new ControlSession(api, device, buzz, () => void reload.current()) : null),
    [api, key],
  );
  const others = useMemo(
    () => along.map((d) => new ControlSession(api, d, () => {}, () => void reload.current())),
    [api, along.map(accessKey).join()],
  );
  const [, redraw] = useState(0);
  useEffect(() => (session ? attach(session, setLive) : setLive(null)), [session]);
  useEffect(() => {
    const ends = others.map((other) => attach(other, () => redraw((n) => n + 1)));
    session?.lead(others);
    return () => {
      session?.lead([]);
      for (const end of ends) end();
    };
  }, [session, others]);
  const there = (devices ?? []).filter((d) => d.online).map((d) => d.id);
  useEffect(() => {
    for (const s of [session, ...others]) if (s && there.includes(s.device.id)) s.forget();
  }, [there.join()]);
  /** The one whose stop needs a word, if any. */
  const unstopped = others.find(({ state }) => state.stop !== 'idle' || state.stopUnconfirmed);
  const troubled = live && (live.stop !== 'idle' || live.stopUnconfirmed) ? session : (unstopped ?? session);

  useEffect(() => {
    const on = () => {
      setAsked(pageInHash() ?? 'Control');
      setSheet(null);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  // A pause that ends by itself: read again then, and once more if this clock runs ahead of the server's.
  useEffect(() => {
    const ends = (devices ?? []).flatMap((d) => (d.pausedUntil ? [Date.parse(d.pausedUntil)] : []));
    if (!ends.length) return;
    const timer = setTimeout(() => void reload.current(), Math.min(3_600_000, Math.max(1000, Math.min(...ends) - Date.now() + 200)));
    return () => clearTimeout(timer);
  }, [devices]);

  const go = (p: Page) => {
    setDraft(null);
    location.hash = p === 'Control' ? '' : `/${p.toLowerCase()}`;
    scrollTo(0, 0);
  };
  /** What the owner changes in one tap: whether it is worn, and the pause. */
  const change = async (d: Device, what: DeviceChange) => {
    try {
      const next = await api.updateDevice(d.id, what);
      setDevices((list) => list && list.map((x) => (x.id === next.id ? next : x)));
      if ('paused' in what) toast(what.paused ? t('Todos en pausa', 'Everyone paused') : t('Todos reanudados', 'Everyone resumed'));
      if ('warn' in what) toast(t('Guardado', 'Saved'));
    } catch (error) {
      toast(explain(error));
    }
  };
  const notice = async (d: Device, on: boolean) => {
    try {
      if (!on) await endNotice(api, d);
      else if (!(await startNotice(api, d))) setSheet('blocked');
    } catch (error) {
      toast(explain(error));
    }
    noticeChanged({});
  };
  const putOn = async (d: Device) => {
    await change(d, { worn: true });
    // The first time is when it makes sense to offer it. The phone asks.
    if (noticeUndecided(d)) await notice(d, true);
  };
  useEffect(() => {
    if (!userId) return;
    setTaking(takingOf(userId));
    void renewTaking(api, userId).catch(console.error);
  }, [api, userId, allowed]);
  /** The answer is for one device and everywhere. The permission is of this browser. */
  const answer = async (d: Device, on: boolean) => {
    if (!userId) return;
    try {
      const takes = on && (await take(api, userId));
      if (on && !takes) setSheet('blocked');
      // Who said yes on another browser keeps it there.
      if (takes || !on || d.takes === null) await api.answerTold(d.id, takes);
      if (takes) toast(t('Avisos activados', 'Notifications on'));
    } catch (error) {
      toast(explain(error));
    }
    setTaking(takingOf(userId));
    await load();
  };
  /** Somebody wants to tell this person something, or they said yes and this browser has not. */
  const teller = (devices ?? []).find((d) => d.told && (d.takes === null || (d.takes && taking === null)));
  const asks = teller && (canTake() || needsHomeScreen());
  const refuse = async (d: Device) => {
    if (d.takes === null) return answer(d, false);
    if (userId) await leaveOut(api, userId).catch((error) => toast(explain(error)));
    setTaking('off');
  };
  const theirs = (devices ?? []).filter((d) => !d.owner);
  const owned = (devices ?? []).filter((d) => d.owner).map((d) => d.id).join();
  useEffect(() => {
    for (const d of devices ?? []) if (d.owner) void renewNotice(api, d).then(() => noticeChanged({}), console.error);
  }, [owned, allowed]);
  const link = (d: Device) => setDraft({ deviceId: d.id, spaceId: d.spaceId, name: d.name, kind: d.kind });

  const mine = device?.owner ? device : devices?.find((d) => d.owner);
  const offline = api.kind === 'offline';
  // Offline there is only the control. Only the owner manages people, others see who shared with them, and a guest has no account to connect anything with.
  const pages = PAGES.filter((p) => (offline ? p === 'Control' : p === 'Acceso' ? device?.owner || (auth.kind !== 'guest' && theirs.length > 0) : p === 'Aparatos' ? auth.kind !== 'guest' : true));
  const page = pages.includes(asked) ? asked : 'Control';
  useEffect(() => void (document.title = `${pageLabel[page]} · ConCurrent`), [page]);
  const sharedWithMe = <Compartido devices={theirs} here={taking === 'on'} onTake={answer} />;
  const firstTime = auth.kind !== 'guest' && !offline && devices?.length === 0;
  const setup = !loadError && draft;
  /** The hub is on the cable of this phone, and the server is out of reach. */
  const wayOffline = live?.link === 'lost' ? offlineLink() : null;
  const guestOver = auth.kind === 'guest' && loadError instanceof ApiError && loadError.status === 401;

  return (
    <ShellContext.Provider value={{ live: troubled === session ? session && live : troubled!.state, about: others.length ? troubled?.device.name : undefined, stop: () => void troubled?.stop(), toast, message }}>
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
        {t('Ir al contenido', 'Skip to content')}
      </a>
      <header class="top">
        <SkyBanner onFound={() => toast(t('Has encontrado la aurora. Elige cielo en Tu cuenta.', 'You found the aurora. Choose your sky in Your account.'))} />
        <Brand />
        {device && !loadError && (
          <nav class="nav" aria-label={t('Pantallas', 'Screens')}>
            {pages.map((p) => (
              <button key={p} aria-current={p === page && !setup ? 'page' : undefined} onClick={() => go(p)}>
                <Icon name={p} />
                <span>{pageLabel[p]}</span>
              </button>
            ))}
          </nav>
        )}
        <div class="top-end">
          <button class="account" aria-label={offline ? t('Ajustes', 'Settings') : t('Tu cuenta', 'Your account')} onClick={() => setSheet('account')}>
            <Icon name="cuenta" />
          </button>
        </div>
      </header>
      <StopFailed />
      {offline ? (
        <aside class="strip offline-mode">
          <i class="dot" />
          {OFFLINE}
        </aside>
      ) : api.kind === 'demo' && !(device?.owner && device.paused && device.worn) ? (
        <p class="strip">
          <b>Demo.</b> {t('No hay ningún aparato conectado.', 'No device is connected.')}
        </p>
      ) : !device || setup || loadError ? null : wayOffline ? (
        <aside class="strip">
          <a href={wayOffline}>{OFFLINE}</a>
        </aside>
      ) : device.owner && device.paused && device.worn ? (
        <aside class="strip" aria-label={t('Pausa', 'Pause')}>
          <span>
            {device.pausedUntil ? (
              <b>{t(`En pausa hasta ${untilTime(device.pausedUntil)}`, `Paused until ${untilTime(device.pausedUntil)}`)}</b>
            ) : (
              <>
                <b>{t('En pausa.', 'Paused.')}</b> {t(`Solo tú puedes usar ${device.name}.`, `Only you can use ${device.name}.`)}
              </>
            )}
          </span>
          <span class="strip-actions">
            {device.pausedUntil && <button onClick={() => void change(device, later(device))}>+10 min</button>}
            <button onClick={() => void change(device, { paused: false })}>{t('Reanudar', 'Resume')}</button>
          </span>
        </aside>
      ) : asks ? (
        <aside class="strip" aria-label={t('Avisos', 'Notifications')}>
          <span>
            <b>{t(`${teller.ownerName ?? 'Quien te invitó'} quiere avisarte cuando se lo ponga.`, `${teller.ownerName ?? 'Whoever invited you'} wants to tell you when they put it on.`)}</b>
            {!canTake() && ' ' + t('Añade ConCurrent a tu pantalla de inicio.', 'Add ConCurrent to your home screen.')}
          </span>
          <span class="strip-actions">
            {canTake() && <button onClick={() => void answer(teller, true)}>{t('Activar', 'Turn on')}</button>}
            <button onClick={() => void refuse(teller)}>{t('No', 'No')}</button>
          </span>
        </aside>
      ) : update && !hidden && !postponed(update) ? (
        <aside class="strip" aria-label={t('Actualización', 'Update')}>
          <b>{t('Hay una versión nueva.', 'There is a new version.')}</b>
          <span class="strip-actions">
            <a href={update.url}>{t('Descargar', 'Download')}</a>
            <button onClick={() => (postpone(update), setHidden(true))}>{t('Luego', 'Later')}</button>
          </span>
        </aside>
      ) : device.owner && device.worn && device.linked && noticeUndecided(device) ? (
        <aside class="strip" aria-label={t('Notificación', 'Notification')}>
          <b>{t('Ten una notificación mientras lo llevas puesto.', 'Keep a notification while you wear it.')}</b>
          <span class="strip-actions">
            <button onClick={() => void notice(device, true)}>{t('Activar', 'Turn on')}</button>
            <button onClick={() => (refuseNotice(device), noticeChanged({}))}>{t('No', 'No')}</button>
          </span>
        </aside>
      ) : (
        live?.simulated && (
          <p class="strip">
            <span>
              <b>{t('Simulador.', 'Simulator.')}</b> {t(`${device.name} no está conectado.`, `${device.name} is not connected.`)}
            </span>
            {device.owner && <button onClick={() => link(device)}>{t('Conectar', 'Connect')}</button>}
          </p>
        )
      )}
      <main id="main" tabIndex={-1}>
        {guestOver ? (
          <Entry
            title={t('Invitación terminada', 'Invitation over')}
            text={t('Pide un enlace nuevo a quien te invitó.', 'Ask whoever invited you for a new link.')}
          />
        ) : loadError ? (
          <Failed title={t('Tus aparatos no han cargado', 'Your devices did not load')} error={loadError} retry={() => load()} />
        ) : !devices ? (
          <Entry title={t('Cargando', 'Loading')} text="" />
        ) : setup ? (
          <Setup
            api={api}
            draft={setup}
            onDraft={setDraft}
            onLeave={() => setDraft(null)}
            onDone={async (id) => {
              // The steps stay up until the new device is really here. Repeating the last one is harmless.
              if (!(await load(id))) throw new TypeError('offline');
              go('Control');
            }}
          />
        ) : firstTime ? (
          <Bienvenida onAdd={() => setDraft({})} />
        ) : !device || !session || !live ? (
          <Entry title={t('Sin aparatos', 'No devices')} text={offline ? '' : t('Esta invitación ya no tiene ningún aparato.', 'This invitation no longer has any device.')} retry={() => void load()} />
        ) : page === 'Control' ? (
          <Control
            session={session}
            state={live}
            online={device.online}
            devices={devices}
            others={others}
            onChoose={choose}
            onCheck={() => void load()}
            onWorn={() => setSheet('worn')}
            onPutOn={() => putOn(device)}
          />
        ) : page === 'Acceso' && !device.owner ? (
          <section class="side" aria-labelledby="acceso-title">
            <h1 id="acceso-title">{t('Acceso', 'Access')}</h1>
            {sharedWithMe}
            <Avanzado api={api} device={device} />
          </section>
        ) : page === 'Acceso' ? (
          <Acceso api={api} device={device} shared={theirs.length > 0 && sharedWithMe} onPause={() => void change(device, { paused: true })} onWarn={(warn) => void change(device, { warn })} onChange={() => void load()} />
        ) : (
          <Aparatos
            api={api}
            devices={devices.filter((d) => d.owner)}
            onAdd={() => setDraft({})}
            onInvited={() => setSheet('invited')}
            onLink={link}
            onChange={async () => void (await load())}
          />
        )}
      </main>
      {sheet === 'worn' && device?.owner && <Puesto device={device} onChange={(what) => void change(device, what)} onNotice={(on) => void notice(device, on)} onClose={() => setSheet(null)} />}
      {sheet === 'blocked' && <Bloqueadas onClose={() => setSheet(null)} />}
      {sheet === 'invited' && <CodeSheet onClose={() => setSheet(null)} />}
      {sheet === 'account' && (
        <Cuenta
          auth={auth}
          name={mine?.ownerName ?? undefined}
          update={update}
          onRename={
            mine && userId
              ? async (name) => {
                  await api.renameMember(mine.spaceId, userId, name);
                  await load();
                }
              : null
          }
          onLeave={async () => {
            session?.release();
            // Whoever signs in here next must not read what is for this person. Without a network, leaving goes first.
            if (userId && given(userId)) await Promise.race([forget(api).catch(console.error), new Promise((done) => setTimeout(done, 3000))]);
          }}
          onDelete={() => {
            // Clerk asks in a window of its own, which an open sheet would cover.
            setSheet(null);
            void auth.confirm!().then((yes) => yes && setSheet('delete'), (error) => toast(explain(error)));
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'delete' && (
        <ConfirmSheet
          title={t('Eliminar la cuenta', 'Delete account')}
          text={
            owned
              ? t('Se borran tus aparatos y todo lo tuyo. Quien hayas invitado pierde el acceso.', 'Your devices and everything of yours are deleted. Everyone you invited loses access.')
              : t('Se borra todo lo tuyo y pierdes el acceso a lo que te han compartido.', 'Everything of yours is deleted, and you lose access to what others shared with you.')
          }
          action={t('Eliminar', 'Delete')}
          run={async (force) => {
            await api.deleteMe(force);
            await auth.deleteAccount!();
          }}
          onDone={() => location.assign('/')}
          onClose={() => setSheet(null)}
        />
      )}
      <Toast />
    </ShellContext.Provider>
  );
}

/** A page with nothing but a sentence, and maybe one way on. `offline` leads to the panel that needs no server. */
export function Entry({ title, text, retry, offline, home }: { title: ComponentChildren; text: string; retry?: () => void; offline?: string | null; home?: boolean }) {
  return (
    <section class="side entry">
      <h1>{title}</h1>
      {text && <p class="intro">{text}</p>}
      {retry && (
        <div class="actions">
          <button class="action" onClick={retry}>
            {t('Reintentar', 'Try again')}
          </button>
          {offline && (
            <a class="plain link" href={offline}>
              {OFFLINE}
            </a>
          )}
        </div>
      )}
      {home && (
        <div class="actions">
          <a class="action link" href="/">
            {t('Ir a ConCurrent', 'Go to ConCurrent')}
          </a>
        </div>
      )}
    </section>
  );
}

const RETRY_MS = 5000;

/** Something did not load. Without a network it tries again by itself, as soon as there is one. */
export function Failed({ title, error, retry }: { title: string; error: unknown; retry: () => Promise<unknown> }) {
  const waiting = unreachable(error);
  const latest = useRef(retry);
  latest.current = retry;
  const trying = useRef(false);
  /** One try at a time: a slow one must not meet the next. */
  const go = () => {
    if (trying.current) return;
    trying.current = true;
    void latest.current().finally(() => (trying.current = false));
  };
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => document.hidden || go(), RETRY_MS);
    addEventListener('online', go);
    return () => {
      clearInterval(timer);
      removeEventListener('online', go);
    };
  }, [waiting]);
  return waiting ? (
    <Entry title={t('Sin conexión', 'Offline')} text={t('Se abrirá en cuanto vuelva.', 'It will open as soon as you are back online.')} retry={go} offline={offlineLink()} />
  ) : (
    <Entry title={title} text={explain(error)} retry={go} />
  );
}

/** Signed-out view: Clerk's sign-in, in the house colours. With an invitation, who sends it and what it allows. `consent` is on the way to authorising an integration. */
export function SignIn({ auth, invitation, consent }: { auth: Auth; invitation?: InvitationPreview; consent?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const other = language === 'es' ? 'en' : 'es';
  useEffect(() => {
    // The form routes in the hash too, and would take one of our pages for a step of its own.
    if (pageInHash()) history.replaceState(null, '', location.pathname + location.search);
    if (el.current) auth.mountSignIn?.(el.current);
  }, []);
  return (
    <main id="main" class="side signin">
      <Brand />
      {invitation && !invitation.used ? (
        <>
          <h1>
            {t(<>{invitation.ownerName ?? 'Alguien'} te <i>invita</i></>, <>{invitation.ownerName ?? 'Someone'} <i>invited</i> you</>)}
          </h1>
          <p class="offer">
            {listText(invitation.devices)}. {summary({ grant: invitation.grant })}.
          </p>
          <p class="intro">{t('Entra o crea una cuenta para usarlo. No necesitas tener un aparato.', 'Sign in or create an account to use it. You do not need a device of your own.')}</p>
        </>
      ) : (
        <>
          <h1>{t('Entra', 'Sign in')}</h1>
          <p class="intro">
            {invitation
              ? t('Este enlace ya se ha usado. Si fuiste tú, entra con la misma cuenta.', 'This link was already used. If it was you, sign in with the same account.')
              : consent
                ? t('Después eliges qué puede hacer la integración.', 'Then you choose what the integration can do.')
                : t('Controla tu PiShock u OpenShock, o el de quien te invite.', 'Control your PiShock or OpenShock, or the one of whoever invites you.')}
          </p>
        </>
      )}
      <div ref={el} />
      {!invitation && !consent && (
        <details class="by-hand">
          <summary>{t('Tengo un código de invitación', 'I have an invitation code')}</summary>
          <CodeForm />
        </details>
      )}
      <p class="sub">
        <a href="/?demo">{t('Probar sin cuenta', 'Try it without an account')}</a> ·{' '}
        <button class="quiet" lang={other} onClick={() => setLanguage(other)}>
          {LANGUAGES[other]}
        </button>
      </p>
      <LegalLinks accept />
    </main>
  );
}
