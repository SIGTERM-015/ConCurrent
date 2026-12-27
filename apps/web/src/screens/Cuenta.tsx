import { useState } from 'preact/hooks';
import { explain } from '../api/errors';
import type { Auth } from '../auth';
import { printURL } from '../ui/ink';
import { Sheet } from '../ui/sheet';
import { useShell } from '../ui/shell';
import { setTheme, theme, THEMES, type Theme } from '../ui/theme';

const TITLE = { clerk: 'Tu cuenta', guest: 'Tu invitación', demo: 'Demostración' };
const ABOUT = {
  guest: 'Entras con un enlace, sin cuenta. Para volver necesitarás el mismo enlace.',
  demo: 'Estás probando ConCurrent sin cuenta y sin aparato.',
};
const LOOKS: Record<Theme, string> = { auto: 'Automático', light: 'Claro', dark: 'Oscuro' };

/** The button goes in Apple's Shortcuts app. An iPad says it is a Mac, but one with a touch screen. */
const onApplePhone = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

type Props = {
  auth: Auth;
  /** How the people invited see this person. Null for who has nothing to share. */
  onRename: ((name: string) => Promise<void>) | null;
  name: string | undefined;
  onLeave: () => void;
  onClose: () => void;
};

export function Cuenta({ auth, name, onRename, onLeave, onClose }: Props) {
  const { toast } = useShell();
  const about = auth.kind === 'clerk' ? auth.name : ABOUT[auth.kind];
  return (
    <Sheet title={TITLE[auth.kind]} onClose={onClose}>
      {about && <p class="whose">{about}</p>}
      {onRename && <Name name={name ?? ''} onSave={onRename} />}
      <Looks />
      <div class="rows">
        {auth.kind === 'clerk' && onApplePhone() && (
          <a class="row" href="/?boton">
            <strong class="text">Botón para el iPhone</strong>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </a>
        )}
        <button
          class="row"
          onClick={() => {
            onLeave();
            auth.signOut().catch((error) => toast(explain(error)));
          }}
        >
          <strong class="text">{auth.kind === 'clerk' ? 'Cerrar sesión' : 'Salir'}</strong>
        </button>
      </div>
    </Sheet>
  );
}

function Name({ name, onSave }: { name: string; onSave: (name: string) => Promise<void> }) {
  const { toast } = useShell();
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const next = draft.trim();
  return (
    <form
      class="between"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        onSave(next)
          .then(() => toast('Guardado'), (error) => toast(explain(error)))
          .finally(() => setBusy(false));
      }}
    >
      <label class="ink-field grow">
        <span>Tu nombre para quien invites</span>
        <input class="ink-input" required maxLength={40} autoComplete="off" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
      </label>
      {next && next !== name && (
        <button class="action" type="submit" disabled={busy}>
          Guardar
        </button>
      )}
    </form>
  );
}

/** Each look shows itself: the print on its own paper. */
function Looks() {
  const [now, setNow] = useState(theme);
  return (
    <div class="looks" role="group" aria-label="Aspecto">
      {THEMES.map((t) => (
        <button key={t} aria-pressed={now === t} onClick={() => (setTheme(t), setNow(t))}>
          <span class="swatch">
            {(['light', 'dark'] as const).map(
              (paper) =>
                (t === 'auto' || t === paper) && (
                  <span key={paper} data-theme={paper}>
                    <img src={printURL()} alt="" />
                  </span>
                ),
            )}
          </span>
          {LOOKS[t]}
        </button>
      ))}
    </div>
  );
}
