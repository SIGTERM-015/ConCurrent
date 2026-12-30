// Who this person is here, and how the app looks to them. What is seldom changed is one level down.
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useState } from 'preact/hooks';
import { explain } from '../api/errors';
import type { Auth } from '../auth';
import type { News } from '../control/news';
import type { Update } from '../control/update';
import { Field, NAMED } from '../ui/field';
import { pageLabel } from '../ui/format';
import { printURL, tornURL } from '../ui/ink';
import { language, LANGUAGES, setLanguage, t, type Language } from '../ui/language';
import { Row } from '../ui/row';
import { LegalLinks } from './LegalLinks';
import { WHATS_NEW, WhatsNew } from './News';
import { type Back, hrefTo, Under } from '../ui/screen';
import { useShell } from '../ui/shell';
import { iconOf, isNightly, setSky, SKIES, sky, type Sky } from '../ui/sky';
import { isDark, onTheme, setTheme, setVision, theme, THEMES, vision, VISIONS, type Theme, type Vision } from '../ui/theme';

const TITLE = { clerk: pageLabel.Account, guest: t('Tu invitación', 'Your invitation'), demo: 'Demo', offline: t('Ajustes', 'Settings') };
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

const APPEARANCE = t('Aspecto', 'Appearance');
const ACCESSIBILITY = t('Accesibilidad', 'Accessibility');
const PROFILE = t('Perfil', 'Profile');

type Props = {
  auth: Auth;
  /** What comes after the account in the address. */
  at: readonly string[];
  /** The page that it opened from. */
  back: Back;
  /** How the people invited see this person. Null for who has nothing to share. */
  onRename: ((name: string) => Promise<void>) | null;
  name: string | undefined;
  /** A newer Android app than the one this is open in. */
  update: Update | null;
  /** What changed in ConCurrent. Null or empty when nothing is known. */
  releases: News | null;
  /** This browser has not shown the last of it. */
  isNews: boolean;
  onLeave: () => Promise<void>;
  onDelete: () => void;
};

export function Account({ auth, at, back, name, update, releases, isNews, onRename, onLeave, onDelete }: Props) {
  const { toast } = useShell();
  const title = TITLE[auth.kind];
  // Each screen has a key, or the link back would stay, with the focus, from one to the next.
  const here = { to: hrefTo('account'), label: title };
  if (auth.kind === 'offline')
    return (
      <Under back={back} title={title}>
        <Looks />
        <Visions />
        <div class="rows apart">
          <Languages />
        </div>
      </Under>
    );
  const hasProfile = onRename || auth.deleteAccount;
  if (at[0] === 'profile' && hasProfile)
    return (
      <Under key="profile" back={here} title={PROFILE}>
        {auth.name && <p class="whose">{auth.name}</p>}
        {onRename && <Name name={name ?? ''} onSave={onRename} />}
        {auth.deleteAccount && (
          <div class="actions far">
            <button class="plain error" onClick={onDelete}>
              {t('Eliminar la cuenta', 'Delete account')}
            </button>
          </div>
        )}
      </Under>
    );
  if (at[0] === 'appearance')
    return (
      <Under key="appearance" back={here} title={APPEARANCE}>
        <Looks />
        {isNightly() && sky() && <Skies />}
      </Under>
    );
  if (at[0] === 'accessibility')
    return (
      <Under key="accessibility" back={here} title={ACCESSIBILITY}>
        <Visions />
      </Under>
    );
  if (at[0] === 'news' && releases?.length) return <WhatsNew all={releases} back={here} />;
  const button = auth.kind === 'clerk' && onApplePhone();
  return (
    <Under back={back} title={title}>
      {auth.kind !== 'clerk' && <p class="whose">{ABOUT[auth.kind]}</p>}
      {hasProfile && (
        <div class="rows">
          <Row to={hrefTo('account', 'profile')} title={PROFILE} note={[name, auth.name].filter(Boolean).join(' · ')} />
        </div>
      )}
      <div class="rows apart">
        <Row to={hrefTo('account', 'appearance')} title={APPEARANCE} note={theme() !== 'auto' && LOOKS[theme()]} />
        <Row to={hrefTo('account', 'accessibility')} title={ACCESSIBILITY} note={vision() !== 'normal' && VISION[vision()][0]} />
        <Languages />
      </div>
      {(releases?.length || update || button) && (
        <div class="rows apart">
          {!!releases?.length && <Row to={hrefTo('account', 'news')} title={WHATS_NEW} end={isNews && <i class="dot" />} />}
          {update && <Row to={update.url} title={t('Actualizar la app', 'Update the app')} note={t('Se descarga de GitHub y la instalas encima.', 'It downloads from GitHub, and you install it over this one.')} />}
          {button && <Row to="/?button" title={t('Botón para el iPhone', 'iPhone button')} />}
        </div>
      )}
      <div class="actions">
        <button class="plain" onClick={() => void onLeave().then(() => auth.signOut()).catch((error) => toast(explain(error)))}>
          {auth.kind === 'clerk' ? t('Cerrar sesión', 'Sign out') : t('Salir', 'Leave')}
        </button>
      </div>
      <LegalLinks />
    </Under>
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
  const title = t('Idioma', 'Language');
  return (
    <Row
      title={title}
      control={
        <span class="languages" role="group" aria-label={title}>
          {(Object.keys(LANGUAGES) as Language[]).map((l) => (
            <button key={l} lang={l} aria-pressed={l === language} onClick={() => l !== language && setLanguage(l)}>
              {LANGUAGES[l]}
            </button>
          ))}
        </span>
      }
    />
  );
}

/** Some to choose from, each of which shows itself. */
function Choices({ title, class: look, children }: { title: string; class?: string; children: ComponentChildren }) {
  const id = useId();
  return (
    <>
      <h2 class="section-title" id={id}>
        {title}
      </h2>
      <div class={'looks' + (look ? ` ${look}` : '')} role="group" aria-labelledby={id}>
        {children}
      </div>
    </>
  );
}

/** Each sky shows the icon that comes with it. */
function Skies() {
  const [now, setNow] = useState(sky);
  return (
    <Choices title={t('Cielo', 'Sky')} class="skies">
      {SKIES.map((s) => (
        <button key={s} aria-pressed={now === s} onClick={() => (setSky(s), setNow(s))}>
          <img src={iconOf(s)} alt="" />
          {SKY[s]}
        </button>
      ))}
    </Choices>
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
    <Choices title={t('Tema', 'Theme')}>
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
    </Choices>
  );
}

/** Each one shows itself: the print of a vibration and the one of Shock, on the paper of now. */
function Visions() {
  useColours();
  return (
    <Choices title={t('Colores', 'Colours')} class="visions">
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
    </Choices>
  );
}
