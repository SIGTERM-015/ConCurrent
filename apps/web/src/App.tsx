import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DemoClient, type ApiClient, type Device } from './api/client';
import type { Auth } from './auth';
import type { Haptic } from './control/gesture';
import { ControlSession, type ControlState } from './control/session';
import { Conexiones } from './screens/Conexiones';
import { Control } from './screens/Control';
import { Gente } from './screens/Gente';
import { Juegos } from './screens/Juegos';
import { Widgets } from './screens/Widgets';
import { clockTime } from './ui/format';
import { Brand, Icon } from './ui/icons';
import { Sheet } from './ui/sheet';

export const PAGES = ['Control', 'Gente', 'Juegos', 'Conexiones', 'Widgets'] as const;
export type Page = (typeof PAGES)[number];

/** Pages live in the hash so a static host never needs to know them, and /g/<token> keeps its path. */
function pageFromHash(): Page {
  const name = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  return PAGES.find((p) => p.toLowerCase() === name.toLowerCase()) ?? 'Control';
}

const buzz = (p: Haptic) => navigator.vibrate?.(p);

export function App({ api, auth }: { api: ApiClient; auth: Auth }) {
  const [page, setPage] = useState<Page>(pageFromHash);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [live, setLive] = useState<ControlState | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [toastText, setToastText] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const toast = (t: string) => {
    setToastText(t);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(''), 2200);
  };

  useEffect(() => {
    const on = () => setPage(pageFromHash());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const load = () => {
    setLoadError(false);
    api.devices().then(
      (d) => {
        setDevices(d);
        setDeviceId((id) => (id && d.some((x) => x.id === id) ? id : (d[0]?.id ?? null)));
      },
      () => setLoadError(true),
    );
  };
  useEffect(load, [api]);

  const device = devices?.find((d) => d.id === deviceId) ?? null;
  const session = useMemo(() => (device ? new ControlSession(api, device, buzz) : null), [api, device?.id]);
  useEffect(() => {
    if (!session) return;
    const off = session.subscribe(setLive);
    session.connect();
    // The browser knows before the socket does: freeze at once rather than wait for a timeout.
    const lose = () => session.lose();
    addEventListener('offline', lose);
    return () => {
      off();
      removeEventListener('offline', lose);
      session.close();
    };
  }, [session]);

  const go = (p: Page) => {
    session?.release();
    location.hash = p === 'Control' ? '' : `/${p.toLowerCase()}`;
    setPage(p);
    scrollTo(0, 0);
  };

  const stop = async () => {
    setLinkOpen(false);
    if (!session) return;
    try {
      await session.stop();
      toast(session.state.link === 'up' ? 'Parado' : 'Parada enviada · Sin enlace en vivo');
    } catch {
      toast('No se pudo confirmar la parada. Vuelve a intentarlo.');
    }
  };

  return (
    <>
      <a class="skip" href="#main">
        Ir al contenido
      </a>
      <header class="top">
        <div class="brand">
          <Brand />
          ConCurrent
        </div>
        <nav class="nav" aria-label="Pantallas">
          {PAGES.map((p) => (
            <button key={p} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)}>
              <Icon name={p} />
              <span>{p}</span>
            </button>
          ))}
        </nav>
        <button class="stop" onPointerDown={() => session?.release()} onClick={stop} disabled={!session}>
          <span class="square" aria-hidden="true" />
          Parar
        </button>
      </header>
      <main id="main">
        {loadError ? (
          <Empty title="Sin conexión con el servidor" text="No se pudieron cargar tus dispositivos." action={['Reintentar', load]} />
        ) : !devices ? (
          <Empty title="Cargando" text="Buscando tus dispositivos…" />
        ) : !device || !session || !live ? (
          <Empty
            title="Nada que tocar todavía"
            text={auth.kind === 'guest' ? 'Esta invitación no tiene dispositivos o ya caducó.' : 'Aún no tienes acceso a ningún dispositivo.'}
          />
        ) : page === 'Control' ? (
          <Control session={session} state={live} devices={devices} onDevice={setDeviceId} onLink={() => setLinkOpen(true)} />
        ) : page === 'Gente' ? (
          <Gente api={api} device={device} toast={toast} />
        ) : page === 'Juegos' ? (
          <Juegos api={api} device={device} toast={toast} />
        ) : page === 'Conexiones' ? (
          <Conexiones api={api} device={device} live={live} onLink={() => setLinkOpen(true)} toast={toast} />
        ) : (
          <Widgets device={device} live={live} open={() => go('Control')} />
        )}
      </main>
      {linkOpen && session && live && (
        <Sheet title="Estado del enlace" onClose={() => setLinkOpen(false)}>
          <p>
            {live.link === 'up'
              ? session.device.isOwner
                ? `Enlazado con tu ${session.device.name.toLowerCase()}.`
                : `Enlazado con ${session.device.name.toLowerCase()} de ${session.device.ownerName}.`
              : live.link === 'connecting'
                ? 'Abriendo el enlace…'
                : 'Enlace interrumpido. La huella conserva el último nivel confirmado.'}
          </p>
          <p>
            Última confirmación: {live.acknowledged} % a las {clockTime(live.ackAt)}.
          </p>
          {api.kind === 'demo' && <p class="sub">Modo demostración: el dispositivo es una simulación local.</p>}
          <div class="actions">
            {live.link !== 'up' && (
              <button class="action" onClick={() => (session.connect(), setLinkOpen(false))}>
                Reconectar
              </button>
            )}
            {live.link === 'up' && api instanceof DemoClient && (
              <button class="plain" onClick={() => (api.dropLink(), setLinkOpen(false))}>
                Simular pérdida de enlace
              </button>
            )}
            {auth.kind !== 'demo' && (
              <button class="plain" onClick={() => void auth.signOut()}>
                {auth.kind === 'guest' ? 'Salir' : 'Cerrar sesión'}
              </button>
            )}
          </div>
        </Sheet>
      )}
      <div class="toast" role="status" aria-live="polite">
        {toastText && <span>{toastText}</span>}
      </div>
    </>
  );
}

function Empty({ title, text, action }: { title: string; text: string; action?: [string, () => void] }) {
  return (
    <section class="side">
      <div class="folio">La huella</div>
      <h1>{title}</h1>
      <p class="intro">{text}</p>
      {action && (
        <div class="actions">
          <button class="action" onClick={action[1]}>
            {action[0]}
          </button>
        </div>
      )}
    </section>
  );
}

/** Signed-out view: Clerk's sign-in, in the house colours. */
export function SignIn({ auth }: { auth: Auth }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (el.current) auth.mountSignIn?.(el.current);
  }, []);
  return (
    <main id="main" class="side signin">
      <div class="brand">
        <Brand />
        ConCurrent
      </div>
      <h1>Entra</h1>
      <p class="intro">Un mando compartido. Soltar es parar.</p>
      <div ref={el} />
    </main>
  );
}
