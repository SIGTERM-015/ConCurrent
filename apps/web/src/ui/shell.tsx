// What shows up everywhere, open sheets included: a stop that failed and the short messages.
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { ControlState } from '../control/session';

export type Shell = {
  /** Null when there is no device. */
  live: ControlState | null;
  /** The device `live` is about, when there are several. */
  about?: string;
  stop: () => void;
  toast: (text: string) => void;
  message: string;
};
export const ShellContext = createContext<Shell>({ live: null, stop: () => {}, toast: () => {}, message: '' });
export const useShell = () => useContext(ShellContext);

/** Lifting the finger is what stops. This only shows up when a stop failed, until one is confirmed. */
export function StopFailed() {
  const { live, stop, about } = useShell();
  if (!live || (live.stop === 'idle' && !live.stopUnconfirmed)) return null;
  if (live.stop === 'done')
    return (
      <p class="stop-failed done" role="status">
        <strong>Parado.</strong>
      </p>
    );
  const sending = live.stop === 'sending';
  return (
    <div class="stop-failed" role="alert">
      <p>
        <strong>No he podido confirmar la parada{about && ` de ${about}`}.</strong> Si sigue, apaga o quita el aparato.
        {live.stopReason && <span> {live.stopReason}</span>}
      </p>
      <button onClick={stop} aria-disabled={sending}>
        {sending ? 'Parando…' : 'Parar otra vez'}
      </button>
    </div>
  );
}

export function Toast() {
  const { message } = useShell();
  return (
    <div class="toast" role="status" aria-live="polite">
      {message && <span>{message}</span>}
    </div>
  );
}
