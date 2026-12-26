import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../api/client';
import { explain } from '../api/errors';
import { Parar, Toast } from './shell';

/** A modal sheet on the native dialog. Everything behind it goes inert, so it carries its own Parar in the same place. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-title"
      // The event comes late: a sheet already replaced by another must not close that one too.
      onClose={() => ref.current && onClose()}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div class="sheet-inner">
        <div class="between">
          <h2 id="sheet-title">{title}</h2>
          <button class="x" aria-label="Cerrar" onClick={() => ref.current?.close()}>
            ×
          </button>
        </div>
        {children}
      </div>
      <div class="sheet-stop">
        <Parar />
      </div>
      <Toast />
    </dialog>
  );
}

/**
 * Asks before something that cannot be undone. When the device did not confirm its stop first, it says so and
 * offers to go on anyway.
 */
export function ConfirmSheet({
  title,
  text,
  action,
  run,
  onDone,
  onClose,
}: {
  title: string;
  text: string;
  action: string;
  run: (force: boolean) => Promise<void>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await run(unconfirmed);
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stop_unconfirmed') setUnconfirmed(true);
      else setError(explain(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{text}</p>
      {unconfirmed && (
        <p class="error" role="alert">
          El aparato no ha confirmado que haya parado. Si sigues, ya no podré pararlo desde aquí: apágalo o quítalo antes.
        </p>
      )}
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      <div class="actions">
        <button class="action danger" disabled={busy} onClick={go}>
          {unconfirmed ? 'Seguir de todas formas' : action}
        </button>
        <button class="plain" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </Sheet>
  );
}
