import type { InvitationPreview } from '@concurrent/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, type ApiClient, type Device } from './api/client';
import { DemoClient } from './api/demo';
import { explain, unreachable } from './api/errors';
import type { Auth } from './auth';
import type { Haptic } from './control/gesture';
import { ControlSession, type ControlState } from './control/session';
import { Bienvenida, CodeForm, CodeSheet } from './screens/Bienvenida';
import { Conexiones } from './screens/Conexiones';
import { Control } from './screens/Control';
import { Gente, summary } from './screens/Gente';
import { Juegos } from './screens/Juegos';
import { draftStore, Setup, type Draft } from './screens/Setup';
import { clockTime } from './ui/format';
import { Brand, Icon } from './ui/icons';
import { Sheet } from './ui/sheet';
import { ShellContext, StopFailed, Toast } from './ui/shell';
import { setTheme, theme, THEMES, type Theme } from './ui/theme';

const PAGES = ['Control', 'Gente', 'Juegos', 'Conexiones'] as const;
type Page = (typeof PAGES)[number];

/** Pages live in the hash so a static host never needs to know them, and /g/<code> keeps its path. */
function pageInHash(): Page | undefined {
  const name = location.hash.replace(/^#\/?/, '').toLowerCase();
  return PAGES.find((p) => p.toLowerCase() === name);
}

const buzz = (p: Haptic) => navigator.vibrate?.(p);

/** Everything about a device that changes what its control may do. */
const accessKey = ({ online: _, paused: __, ...rest }: Device) => JSON.stringify(rest);

const CHOSEN_KEY = 'concurrent-aparatos';
function savedChoice(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CHOSEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Keeps a session linked while the page is in use. */
function attach(session: ControlSession, onState: (state: ControlState) => void) {
  const off = session.subscribe(onState);
  session.connect();
  const release = () => session.release();
  const visibility = () => (document.hidden ? session.release() : session.wake());
  const wake = () => session.wake();
  const lose = () => session.lose();
  // Every way of leaving, hiding or turning the screen lifts the finger.
  const leaving = ['blur', 'pagehide', 'hashchange', 'resize', 'orientationchange'] as const;
  for (const event of leaving) addEventListener(event, release);
  document.addEventListener('visibilitychange', visibility);
  addEventListener('pageshow', wake);
  addEventListener('online', wake);
  addEventListener('offline', lose);
  return () => {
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
  const [sheet, setSheet] = useState<'link' | 'account' | 'invited' | null>(null);
  const [message, setMessage] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const toast = (text: string) => {
    setMessage(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setMessage(''), 2600);
  };

  const load = async (select?: string) => {
    try {
      const [me, list] = await Promise.all([api.me(), api.devices()]);
      setLoadError(null);
      setUserId(me.actor.kind === 'member' ? me.actor.id : null);
      if (me.actor.kind === 'member' && devices === null && !joined) setDraftState(draftStore.read(me.actor.id));
      setDevices(list);
      setChosen((ids) => {
        const here = ids.filter((id) => list.some((d) => d.id === id));
        if (select && !here.includes(select) && list.some((d) => d.id === select)) return [select];
        return here.length ? here : list.slice(0, 1).map((d) => d.id);
      });
      return true;
    } catch (error) {
      // A bad moment on the network must not take the control away. Lost access must.
      if (devices === null || (error instanceof ApiError && error.status === 401)) setLoadError(error);
      return false;
    }
  };
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => void load(joined), [api]);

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

  const go = (p: Page) => {
    setDraft(null);
    location.hash = p === 'Control' ? '' : `/${p.toLowerCase()}`;
    scrollTo(0, 0);
  };
  const pause = async (d: Device, paused: boolean) => {
    try {
      const next = await api.pauseDevice(d.id, paused);
      setDevices((list) => list && list.map((x) => (x.id === next.id ? next : x)));
      toast(paused ? 'Todos en pausa' : 'Pueden seguir');
    } catch (error) {
      toast(explain(error));
    }
  };
  const link = (d: Device) => setDraft({ deviceId: d.id, spaceId: d.spaceId, name: d.name, kind: d.kind });

  // Only the owner manages people, and a guest has no account to connect anything with.
  const pages = PAGES.filter((p) => (p === 'Gente' ? device?.owner : p === 'Conexiones' ? auth.kind !== 'guest' : true));
  const page = pages.includes(asked) ? asked : 'Control';
  useEffect(() => void (document.title = `${page} · ConCurrent`), [page]);
  const firstTime = auth.kind !== 'guest' && devices?.length === 0;
  const setup = !loadError && draft;
  const guestOver = auth.kind === 'guest' && loadError instanceof ApiError && loadError.status === 401;

  return (
    <ShellContext.Provider value={{ live: troubled === session ? session && live : troubled!.state, about: others.length ? troubled?.device.name : undefined, stop: () => void troubled?.stop(), toast, message }}>
      <a class="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
        Ir al contenido
      </a>
      <header class="top">
        <div class="brand">
          <Brand />
          <span>ConCurrent</span>
        </div>
        {device && !loadError && (
          <nav class="nav" aria-label="Pantallas">
            {pages.map((p) => (
              <button key={p} aria-current={p === page && !setup ? 'page' : undefined} onClick={() => go(p)}>
                <Icon name={p} />
                <span>{p}</span>
              </button>
            ))}
          </nav>
        )}
        <div class="top-end">
          <button class="account" aria-label="Tu cuenta" onClick={() => setSheet('account')}>
            <Icon name="cuenta" />
          </button>
        </div>
      </header>
      <StopFailed />
      {api.kind === 'demo' && !(device?.owner && device.paused) ? (
        <p class="strip">
          <b>Demostración.</b> Nada de lo que toques llega a un aparato.
        </p>
      ) : !device || setup || loadError ? null : device.owner && device.paused ? (
        <p class="strip">
          <span>
            <b>En pausa.</b> Solo tú puedes usar {device.name}.
          </span>
          <button onClick={() => void pause(device, false)}>Reanudar</button>
        </p>
      ) : (
        live?.simulated && (
          <p class="strip">
            <span>
              <b>Simulador.</b> {device.name} no está vinculado: aquí no llega nada.
            </span>
            {device.owner && <button onClick={() => link(device)}>Vincular</button>}
          </p>
        )
      )}
      <main id="main" tabIndex={-1}>
        {guestOver ? (
          <Entry
            title={
              <>
                Esta invitación <i>terminó</i>
              </>
            }
            text="Pide un enlace nuevo a quien te invitó."
          />
        ) : loadError ? (
          <Failed title="No puedo cargar tus aparatos" error={loadError} retry={() => load()} />
        ) : !devices ? (
          <Entry title="Un momento" text="Buscando tus aparatos…" />
        ) : setup ? (
          <Setup
            api={api}
            draft={setup}
            first={firstTime}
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
          <Entry title="Nada que tocar" text="Esta invitación ya no tiene ningún aparato." retry={() => void load()} />
        ) : page === 'Control' ? (
          <Control
            session={session}
            state={live}
            online={device.online}
            devices={devices}
            others={others}
            onChoose={choose}
            onLink={() => setSheet('link')}
            onCheck={() => void load()}
          />
        ) : page === 'Gente' ? (
          <Gente api={api} device={device} onPause={() => void pause(device, true)} onChange={() => void load()} />
        ) : page === 'Juegos' ? (
          <Juegos api={api} device={device} />
        ) : (
          <Conexiones
            api={api}
            devices={devices.filter((d) => d.owner)}
            live={live}
            onLiveLink={() => setSheet('link')}
            onAdd={() => setDraft({})}
            onInvited={() => setSheet('invited')}
            onLink={link}
            onChange={async () => void (await load())}
          />
        )}
      </main>
      {sheet === 'link' && session && live && (
        <Sheet title="Estado del enlace" onClose={() => setSheet(null)}>
          <p>
            {live.link === 'up'
              ? live.simulated
                ? 'Enlazado con el simulador. No llega a ningún aparato.'
                : `Enlazado con ${session.device.name}.`
              : live.link === 'ended'
                ? 'Ya no tienes acceso a este aparato.'
                : live.link === 'connecting'
                  ? 'Abriendo el enlace…'
                  : 'Se ha cortado. Sigo intentándolo.'}
          </p>
          <p>
            {live.ackAt === null
              ? 'El aparato todavía no ha confirmado nada.'
              : `Última confirmación: ${live.acknowledged} % a las ${clockTime(live.ackAt)}.`}
          </p>
          <div class="actions">
            {live.link !== 'up' && (
              <button class="action" onClick={() => (session.connect(), setSheet(null))}>
                Reconectar
              </button>
            )}
            {live.link === 'up' && api instanceof DemoClient && (
              <button class="plain" onClick={() => (api.dropLink(), setSheet(null))}>
                Simular pérdida de enlace
              </button>
            )}
          </div>
        </Sheet>
      )}
      {sheet === 'invited' && <CodeSheet onClose={() => setSheet(null)} />}
      {sheet === 'account' && (
        <Sheet title={auth.kind === 'clerk' ? 'Tu cuenta' : auth.kind === 'guest' ? 'Tu invitación' : 'Demostración'} onClose={() => setSheet(null)}>
          <p>
            {auth.kind === 'clerk'
              ? 'Al cerrar sesión se para lo que estés enviando.'
              : auth.kind === 'guest'
                ? 'Entras con un enlace, sin cuenta. Para volver necesitarás el mismo enlace.'
                : 'Estás probando ConCurrent sin cuenta y sin aparato.'}
          </p>
          <Look />
          <div class="actions">
            <button
              class="action"
              onClick={() => {
                session?.release();
                auth.signOut().catch((error) => toast(explain(error)));
              }}
            >
              {auth.kind === 'clerk' ? 'Cerrar sesión' : 'Salir'}
            </button>
            {auth.kind === 'clerk' && device && (
              <a class="plain link" href="/?boton">
                Botón para el iPhone
              </a>
            )}
          </div>
        </Sheet>
      )}
      <Toast />
    </ShellContext.Provider>
  );
}

const LOOKS: Record<Theme, string> = { auto: 'Como el sistema', light: 'Claro', dark: 'Oscuro' };

function Look() {
  const [now, setNow] = useState(theme);
  return (
    <>
      <h3 id="look-title">Aspecto</h3>
      <div class="modes" role="group" aria-labelledby="look-title">
        {THEMES.map((t) => (
          <button key={t} aria-pressed={now === t} class={'mode-pill' + (now === t ? ' active' : '')} onClick={() => (setTheme(t), setNow(t))}>
            {LOOKS[t]}
          </button>
        ))}
      </div>
    </>
  );
}

/** A page with nothing but a sentence, and maybe one way on. */
export function Entry({ title, text, retry, home }: { title: ComponentChildren; text: string; retry?: () => void; home?: boolean }) {
  return (
    <section class="side entry">
      <div class="folio">La huella</div>
      <h1>{title}</h1>
      <p class="intro">{text}</p>
      {retry && (
        <div class="actions">
          <button class="action" onClick={retry}>
            Reintentar
          </button>
        </div>
      )}
      {home && (
        <div class="actions">
          <a class="action link" href="/">
            Ir a ConCurrent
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
    <Entry title="Sin conexión" text="No llego al servidor. Sigo intentándolo y entraré solo." retry={go} />
  ) : (
    <Entry title={title} text={explain(error)} retry={go} />
  );
}

/** Signed-out view: Clerk's sign-in, in the house colours. With an invitation, who sends it and what it allows. */
export function SignIn({ auth, invitation }: { auth: Auth; invitation?: InvitationPreview }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The form routes in the hash too, and would take one of our pages for a step of its own.
    if (pageInHash()) history.replaceState(null, '', location.pathname + location.search);
    if (el.current) auth.mountSignIn?.(el.current);
  }, []);
  return (
    <main id="main" class="side signin">
      <div class="brand">
        <Brand />
        ConCurrent
      </div>
      {invitation && !invitation.used ? (
        <>
          <h1>
            {invitation.ownerName ?? 'Alguien'} te <i>invita</i>
          </h1>
          <p class="offer">
            {new Intl.ListFormat('es').format(invitation.devices)}. {summary({ kind: 'member', grant: invitation.grant })}.
          </p>
          <p class="intro">Entra o crea tu cuenta y ya está. No necesitas tener ningún aparato.</p>
        </>
      ) : (
        <>
          <h1>Entra</h1>
          <p class="intro">
            {invitation
              ? 'Este enlace ya se usó. Si fuiste tú, entra con la misma cuenta.'
              : 'Para usar tu aparato, o el de quien te invite. No hace falta tener uno.'}
          </p>
        </>
      )}
      <div ref={el} />
      {!invitation && (
        <details class="by-hand">
          <summary>Tengo un código de invitación</summary>
          <CodeForm />
        </details>
      )}
      <p class="sub">
        ¿Solo quieres mirar? <a href="/?demo">Abre la demostración</a>.
      </p>
    </main>
  );
}
