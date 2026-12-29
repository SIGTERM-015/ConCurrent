import { useEffect, useState } from 'preact/hooks';
import { explain } from '../api/errors';
import type { Auth } from '../auth';
import type { Update } from '../control/update';
import { Field, NAMED } from '../ui/field';
import { printURL, tornURL } from '../ui/ink';
import { language, LANGUAGES, setLanguage, t, type Language } from '../ui/language';
import { Row } from '../ui/row';
import { Sheet } from '../ui/sheet';
import { LegalLinks } from './Legal';
import { WHATS_NEW } from './News';
import { hrefTo } from '../ui/screen';
import { useShell } from '../ui/shell';
import { iconOf, isNightly, setSky, SKIES, sky, type Sky } from '../ui/sky';
import { isDark, onTheme, setTheme, setVision, theme, THEMES, vision, VISIONS, type Theme, type Vision } from '../ui/theme';
import { EveryoneWarn } from '../ui/warn';

const TITLE = { clerk: t('Tu cuenta', 'Your account'), guest: t('Tu invitación', 'Your invitation'), demo: 'Demo', offline: t('Ajustes', 'Settings') };
const ABOUT = {
  guest: t('Has entrado con un enlace, sin cuenta. Guárdalo para volver.', 'You came in with a link, without an account. Keep it to come back.'),
  demo: t('Sin cuenta y sin aparato.', 'No account and no device.'),
};
const LOOKS: Record<Theme, string> = { auto: t('Automático', 'Automatic'), light: t('Claro', 'Light'), dark: t('Oscuro', 'Dark') };
/** The name of each set of colours, and the types that it is for. */
const VISION: Record<Vision, [name: string, types: string[]]> = {
  normal: [t('Normales', 'Normal'), []],
  cvd: [t('Daltonismo', 'Colour blind'), [t('Protanopía', 'Protanopia'), t('Deuteranopía', 'Deuteranopia'), t('Tritanopía', 'Tritanopia')]],
  achroma: [t('Sin color', 'No colour'), [t('Acromatopsia', 'Achromatopsia')]],
};

const SKY: Record<Sky, string> = { dusk: t('Atardecer', 'Dusk'), aurora: 'Aurora' };

/** The button goes in Apple's Shortcuts app. An iPad says it is a Mac, but one with a touch screen. */
const onApplePhone = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

type Props = {
  auth: Auth;
  /** How the people invited see this person. Null for who has nothing to share. */
  onRename: ((name: string) => Promise<void>) | null;
  name: string | undefined;
  /** The vibration before the shocks of everyone else on the devices of this person. Null for who has none. */
  warn: { value: number | null; onChange: (value: number | null) => void } | null;
  /** A newer Android app than the one this is open in. */
  update: Update | null;
  /** What changed in ConCurrent, and whether this browser has shown the last of it. Null when nothing is known. */
  news: 'read' | 'unread' | null;
  onLeave: () => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

export function Account({ auth, name, warn, update, news, onRename, onLeave, onDelete, onClose }: Props) {
  const { toast } = useShell();
  if (auth.kind === 'offline')
    return (
      <Sheet title={TITLE.offline} onClose={onClose}>
        <Looks />
        <Visions />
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
      <Visions />
      {isNightly() && sky() && <Skies />}
      <div class="rows">
        {warn && <EveryoneWarn {...warn} />}
        <Languages />
        {news && <Row title={WHATS_NEW} end={news === 'unread' && <i class="dot" />} opens onTap={() => (onClose(), (location.hash = hrefTo('control', 'news')))} />}
        {update && <Row title={t('Actualizar la app', 'Update the app')} note={t('Se descarga de GitHub y la instalas encima.', 'It downloads from GitHub, and you install it over this one.')} to={update.url} />}
        {auth.kind === 'clerk' && onApplePhone() && <Row title={t('Botón para el iPhone', 'iPhone button')} to="/?button" />}
        <Row title={auth.kind === 'clerk' ? t('Cerrar sesión', 'Sign out') : t('Salir', 'Leave')} onTap={() => void onLeave().then(() => auth.signOut()).catch((error) => toast(explain(error)))} />
        {auth.deleteAccount && <Row title={t('Eliminar la cuenta', 'Delete account')} onTap={onDelete} />}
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
      <Field label={t('Tu nombre para quien invites', 'Your name for the people you invite')} grow {...NAMED} value={draft} onInput={setDraft} />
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

/** Draws again when the colours change. */
function useColours() {
  const [, redraw] = useState({});
  useEffect(() => onTheme(() => redraw({})), []);
}

/** Each look shows itself: the print on its own paper. */
function Looks() {
  useColours();
  return (
    <div class="looks" role="group" aria-label={t('Aspecto', 'Appearance')}>
      {THEMES.map((t) => (
        <button key={t} aria-pressed={theme() === t} onClick={() => setTheme(t)}>
          <span class="swatch">
            {(['light', 'dark'] as const).map(
              (paper) =>
                (t === 'auto' || t === paper) && (
                  <span key={paper} data-theme={paper} data-vision={vision()}>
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

/** Each one shows itself: the print of a vibration and the one of Shock, on the paper of now. */
function Visions() {
  useColours();
  return (
    <div class="looks visions" role="group" aria-label={t('Colores', 'Colours')}>
      {VISIONS.map((v) => (
        <button key={v} aria-pressed={vision() === v} onClick={() => setVision(v)}>
          <span class="swatch">
            <span data-theme={isDark() ? 'dark' : 'light'} data-vision={v}>
              {[printURL(), v === 'achroma' ? tornURL() : printURL()].map((url, i) => (
                <i key={i} style={{ maskImage: `url(${url})` }} />
              ))}
            </span>
          </span>
          {VISION[v][0]}
          <small>
            {VISION[v][1].map((type) => (
              <span key={type}>{type}</span>
            ))}
          </small>
        </button>
      ))}
    </div>
  );
}
