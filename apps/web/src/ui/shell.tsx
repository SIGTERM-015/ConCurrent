// What stays reachable everywhere, open sheets included: Parar and the short messages.
import { createContext } from 'preact';
import { useContext, useRef } from 'preact/hooks';
import type { ControlState } from '../control/session';

export type Shell = {
  /** Null when there is no device to stop. */
  live: ControlState | null;
  stop: () => void;
  toast: (text: string) => void;
  message: string;
};
export const ShellContext = createContext<Shell>({ live: null, stop: () => {}, toast: () => {}, message: '' });
export const useShell = () => useContext(ShellContext);

const LABEL = { idle: 'Parar', sending: 'Parando…', done: 'Parado', failed: 'Reintentar' } as const;
/** The click that ends a touch comes right after it. */
const SAME_TOUCH_MS = 700;

export function Parar() {
  const { live, stop } = useShell();
  const touchedAt = useRef(-Infinity);
  if (!live) return null;
  const failed = live.stop === 'failed' || (live.stopUnconfirmed && live.stop !== 'sending');
  const state = failed ? 'failed' : live.stop;
  return (
    <>
      <button
        class={`stop ${state}`}
        // On the way down, and not on click: a second finger never gets a click.
        onPointerDown={(e) => {
          touchedAt.current = e.timeStamp;
          stop();
        }}
        onClick={(e) => {
          if (e.timeStamp - touchedAt.current > SAME_TOUCH_MS) stop();
        }}
      >
        <span class="square" aria-hidden="true" />
        {LABEL[state]}
      </button>
      <span class="visually-hidden" role="status">
        {state === 'done' && 'Parado'}
      </span>
      {failed && (
        <p class="stop-failed" role="alert">
          <strong>No he podido confirmar la parada.</strong> Si sigue, apaga o quita el aparato.
          {live.stopReason && <span> {live.stopReason}</span>}
        </p>
      )}
    </>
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
