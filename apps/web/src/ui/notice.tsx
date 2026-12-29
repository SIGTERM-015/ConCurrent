// What went wrong, where it happened.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { t } from './language';

export const AGAIN = t('Reintentar', 'Try again');

/** One line, or nothing without a text. */
export const Failure = ({ text }: { text: ComponentChildren }) =>
  text ? (
    <p class="error" role="alert">
      {text}
    </p>
  ) : null;

/** What is not here yet, in its place. */
export const Loading = ({ text = t('Cargando…', 'Loading…') }: { text?: string }) => (
  <p class="sub pad" role="status">
    {text}
  </p>
);

/** What is asked before something goes on without a stop that was confirmed. */
export const UNCONFIRMED = t('El aparato no ha confirmado la parada. Apágalo o quítatelo antes de seguir.', 'The device did not confirm it stopped. Turn it off or take it off before you go on.');
export const ANYWAY = t('Seguir de todas formas', 'Continue anyway');

/** With a way on. `children` are the other buttons. */
export function Problem({ text, label = AGAIN, danger, busy, run, children }: { text: ComponentChildren; label?: string; danger?: boolean; busy?: boolean; run?: (() => void) | undefined; children?: ComponentChildren }) {
  return (
    <div class="problem" role="alert">
      <p>{text}</p>
      {run && (
        <div class="actions">
          <button type="button" class={'action' + (danger ? ' danger' : '')} disabled={busy} onClick={run}>
            {label}
          </button>
          {children}
        </div>
      )}
    </div>
  );
}

/** In the place of a list that did not load: what is known from before may not be so any more. */
export function NotLoaded({ why, retry }: { why: string; retry: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return <Problem text={`${t('La lista no ha cargado.', 'The list did not load.')} ${why}`} busy={busy} run={() => (setBusy(true), void retry().finally(() => setBusy(false)))} />;
}
