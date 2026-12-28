import { useState } from 'preact/hooks';
import { explain } from '../api/errors';
import type { Auth } from '../auth';
import type { Update } from '../control/update';
import { printURL } from '../ui/ink';
import { language, LANGUAGES, setLanguage, t, type Language } from '../ui/language';
import { Sheet } from '../ui/sheet';
import { LegalLinks } from './Legal';
import { useShell } from '../ui/shell';
import { iconOf, isNightly, setSky, SKIES, sky, type Sky } from '../ui/sky';
import { setTheme, theme, THEMES, type Theme } from '../ui/theme';

const TITLE = { clerk: t('Tu cuenta', 'Your account'), guest: t('Tu invitación', 'Your invitation'), demo: 'Demo', offline: t('Ajustes', 'Settings') };
const ABOUT = {
  guest: t('Has entrado con un enlace, sin cuenta. Guárdalo para volver.', 'You came in with a link, without an account. Keep it to come back.'),
  demo: t('Sin cuenta y sin aparato.', 'No account and no device.'),
};
const LOOKS: Record<Theme, string> = { auto: t('Automático', 'Automatic'), light: t('Claro', 'Light'), dark: t('Oscuro', 'Dark') };

const SKY: Record<Sky, string> = { dusk: t('Atardecer', 'Dusk'), aurora: 'Aurora' };

/** The button goes in Apple's Shortcuts app. An iPad says it is a Mac, but one with a touch screen. */
const onApplePhone = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

type Props = {
  auth: Auth;
  /** How the people invited see this person. Null for who has nothing to share. */
  onRename: ((name: string) => Promise<void>) | null;
  name: string | undefined;
  /** A newer Android app than the one this is open in. */
  update: Update | null;
  onLeave: () => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

export function Cuenta({ auth, name, update, onRename, onLeave, onDelete, onClose }: Props) {
  const { toast } = useShell();
  if (auth.kind === 'offline')
    return (
      <Sheet title={TITLE.offline} onClose={onClose}>
        <Looks />
        <div class="rows">
          <Languages />
        </div>
      </Sheet>
    );
  const about = auth.kind === 'clerk' ? auth.name : ABOUT[auth.kind];
  return (
    <Sheet title={TITLE[auth.kind]} onClose={onClose}>
      {about && <p class="whose">{about}</p>}
      {onRename && <Name name={name ?? ''} onSave={onRename} />}
      <Looks />
      {isNightly() && sky() && <Skies />}
      <div class="rows">
        <Languages />
        {update && (
          <a class="row" href={update.url}>
            <span class="text">
              <strong>{t('Actualizar la app', 'Update the app')}</strong>
              <small>{t('Se descarga de GitHub y la instalas encima.', 'It downloads from GitHub, and you install it over this one.')}</small>
            </span>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </a>
        )}
        {auth.kind === 'clerk' && onApplePhone() && (
          <a class="row" href="/?boton">
            <strong class="text">{t('Botón para el iPhone', 'iPhone button')}</strong>
            <span class="arrow" aria-hidden="true">
              ↗
            </span>
          </a>
        )}
        <button
          class="row"
          onClick={() => {
            void onLeave().then(() => auth.signOut()).catch((error) => toast(explain(error)));
          }}
        >
          <strong class="text">{auth.kind === 'clerk' ? t('Cerrar sesión', 'Sign out') : t('Salir', 'Leave')}</strong>
        </button>
        {auth.deleteAccount && (
          <button class="row" onClick={onDelete}>
            <strong class="text">{t('Eliminar la cuenta', 'Delete account')}</strong>
          </button>
        )}
      </div>
      <LegalLinks />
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
          .then(() => toast(t('Guardado', 'Saved')), (error) => toast(explain(error)))
          .finally(() => setBusy(false));
      }}
    >
      <label class="ink-field grow">
        <span>{t('Tu nombre para quien invites', 'Your name for the people you invite')}</span>
        <input class="ink-input" required maxLength={40} autoComplete="off" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
      </label>
      {next && next !== name && (
        <button class="action" type="submit" disabled={busy}>
          {t('Guardar', 'Save')}
        </button>
      )}
    </form>
  );
}

function Languages() {
  return (
    <div class="row languages" role="group" aria-label={t('Idioma', 'Language')}>
      <strong class="text">{t('Idioma', 'Language')}</strong>
      {(Object.keys(LANGUAGES) as Language[]).map((l) => (
        <button key={l} lang={l} aria-pressed={l === language} onClick={() => l !== language && setLanguage(l)}>
          {LANGUAGES[l]}
        </button>
      ))}
    </div>
  );
}

/** Each sky shows the icon that comes with it. */
function Skies() {
  const [now, setNow] = useState(sky);
  return (
    <div class="looks skies" role="group" aria-label={t('Cielo', 'Sky')}>
      {SKIES.map((s) => (
        <button key={s} aria-pressed={now === s} onClick={() => (setSky(s), setNow(s))}>
          <img src={iconOf(s)} alt="" />
          {SKY[s]}
        </button>
      ))}
    </div>
  );
}

/** Each look shows itself: the print on its own paper. */
function Looks() {
  const [now, setNow] = useState(theme);
  return (
    <div class="looks" role="group" aria-label={t('Aspecto', 'Appearance')}>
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
