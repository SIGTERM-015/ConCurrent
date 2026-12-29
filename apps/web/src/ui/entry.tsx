import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { explain, unreachable } from '../api/errors';
import { offlineLink } from '../control/notice';
import { Brand } from './icons';
import { t } from './language';
import { AGAIN } from './notice';

export const OFFLINE = t('Modo offline', 'Offline mode');

/** A page with nothing but a sentence, and maybe one way on. `offline` leads to the panel that needs no server. */
export function Entry({ title, text, retry, offline, home }: { title: ComponentChildren; text: string; retry?: () => void; offline?: string | null; home?: boolean }) {
  return (
    <section class="side">
      <h1>{title}</h1>
      {text && <p class="intro">{text}</p>}
      {retry && (
        <div class="actions">
          <button class="action" onClick={retry}>
            {AGAIN}
          </button>
          {offline && (
            <a class="plain" href={offline}>
              {OFFLINE}
            </a>
          )}
        </div>
      )}
      {home && (
        <div class="actions">
          <a class="action" href="/">
            {t('Ir a ConCurrent', 'Go to ConCurrent')}
          </a>
        </div>
      )}
    </section>
  );
}

/** The way back to what asked for this page. The browser may ask before it opens an app, and stay here meanwhile. */
export const WayBack = ({ title, to, children }: { title: string; to: string; children: ComponentChildren }) => (
  <main id="main" class="side consent">
    <Brand />
    <h1>{title}</h1>
    <a class="action big" href={to}>
      {children}
    </a>
  </main>
);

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
  // Before it is painted: the network may be back by the time that somebody reads that there is none.
  useLayoutEffect(() => {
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
