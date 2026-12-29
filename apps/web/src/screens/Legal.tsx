// What this server keeps about people, and the terms. Only where whoever runs it says how to reach them: CONTACT in the
// Worker, which apps/worker/src/page.ts writes in the page.
import type { ComponentChildren } from 'preact';
import { language, LANGUAGES, setLanguage, t } from '../ui/language';
import { Brand } from '../ui/icons';

const PAGES = { '/privacy': 'privacy', '/terms': 'terms' } as const;
type Page = (typeof PAGES)[keyof typeof PAGES];
const contact = () => document.documentElement.dataset.contact;
export const legalPage = (): Page | null => (contact() ? (PAGES[location.pathname as keyof typeof PAGES] ?? null) : null);

export function LegalLinks({ accept }: { accept?: boolean }) {
  if (!contact()) return null;
  const terms = <a href="/terms">{accept ? t('condiciones', 'terms') : t('Condiciones', 'Terms')}</a>;
  const privacy = <a href="/privacy">{accept ? t('privacidad', 'privacy policy') : t('Privacidad', 'Privacy')}</a>;
  return (
    <p class="sub legal-links">
      {accept ? t(<>Al entrar aceptas las {terms}. Lee también la {privacy}.</>, <>By signing in you accept the {terms}. Read the {privacy} too.</>) : <>{terms} · {privacy}</>}
    </p>
  );
}

export function Legal({ page }: { page: Page }) {
  const other = language === 'es' ? 'en' : 'es';
  const title = page === 'privacy' ? t('Privacidad', 'Privacy') : t('Condiciones', 'Terms');
  document.title = `${title} · ConCurrent`;
  const mail = <a href={`mailto:${contact()}`}>{contact()}</a>;
  return (
    <main id="main" class="side legal">
      <Brand />
      <h1>{title}</h1>
      <p class="sub">
        {t('28 de diciembre de 2026', '28 December 2026')} · <a href="/">{t('Abrir ConCurrent', 'Open ConCurrent')}</a> ·{' '}
        <button class="quiet" lang={other} onClick={() => setLanguage(other)}>
          {LANGUAGES[other]}
        </button>
      </p>
      {page === 'privacy' ? <Privacy mail={mail} /> : <Terms mail={mail} />}
    </main>
  );
}

type Text = { mail: ComponentChildren };
const List = ({ items }: { items: ComponentChildren[] }) => (
  <ul>
    {items.map((item, i) => (
      <li key={i}>{item}</li>
    ))}
  </ul>
);

const Privacy = ({ mail }: Text) =>
  t(
    <>
      <p>Guardamos lo que la app necesita para funcionar y nada más. No hay anuncios ni analítica, y no vendemos datos.</p>
      <h2>Qué guardamos</h2>
      <List
        items={[
          <><b>Tu cuenta.</b> Tu correo y, si entras con Discord, tu identificador, tu nombre y tu foto de allí. Si pones una contraseña, se guarda de forma que nadie la puede leer. También desde dónde y con qué navegador entras.</>,
          <><b>Tus aparatos.</b> Su nombre, si lo llevas puesto, las pausas, el móvil o el navegador que tiene el hub por USB, y tus claves de PiShock u OpenShock, cifradas. De un hub conectado a ConCurrent, su nombre y la versión de su firmware. La contraseña del Wi-Fi va por el cable al hub y no nos llega.</>,
          <><b>Con quién compartes.</b> Los nombres que pones, los permisos, los enlaces, las claves de API y los botones.</>,
          <><b>Los avisos.</b> La dirección que da tu navegador para recibirlos, y tu idioma.</>,
          <><b>El uso.</b> Quién usó qué aparato, cuándo, con qué modo, intensidad y duración. Se borra a los 30 días.</>,
          <><b>Las integraciones.</b> Las que autorizas, en qué aparatos y con qué límites.</>,
          <><b>La IP de quien llama a un webhook o registra una integración.</b> Un día como mucho, para frenar abusos.</>,
        ]}
      />
      <p>Las pulsaciones de tu pulsera no salen de tu teléfono. Tampoco el aspecto que eliges.</p>
      <h2>Quién más interviene</h2>
      <List
        items={[
          <><b>Cloudflare</b> aloja la app y la base de datos.</>,
          <><b>Clerk</b> guarda las cuentas y te deja entrar. <b>Discord</b> le dice quién eres, si entras con él.</>,
          <><b>PiShock</b> u <b>OpenShock</b> reciben las órdenes para tu aparato. Si pones tu propio servidor de OpenShock, las recibe él. Si el hub está conectado a ConCurrent, no las recibe nadie más.</>,
          <><b>El servicio de avisos de tu navegador</b>, como el de Google, los entrega. Van cifrados y no los puede leer.</>,
          <><b>GitHub</b> recibe una petición de la app de Android cuando busca versiones nuevas.</>,
        ]}
      />
      <p>Algunos están fuera de la Unión Europea, sobre todo en Estados Unidos.</p>
      <h2>Quién ve tus datos</h2>
      <p>Quien te comparte un aparato ve el nombre que te puso, tus permisos y lo que le envías. Quien invitas ve tu nombre y el de tu aparato. Una integración que autorizas ve los aparatos que elegiste y su estado, y el dueño del aparato ve que la autorizaste. Quien gestiona este servidor puede acceder a la base de datos para mantenerlo.</p>
      <h2>Cuánto tiempo</h2>
      <p>Hasta que lo borres. En Tu cuenta, en Perfil, <b>Eliminar la cuenta</b> borra tu cuenta, tus aparatos y todo lo tuyo al momento. Las copias de seguridad de la base de datos duran hasta 30 días más.</p>
      <h2>Tus derechos</h2>
      <p>Usamos tus datos para darte el servicio que pides y para protegerlo de abusos. Puedes pedir una copia, corregirlos, borrarlos u oponerte escribiendo a {mail}. También puedes reclamar ante la autoridad de protección de datos de tu país.</p>
    </>,
    <>
      <p>We keep what the app needs to work and nothing else. There are no ads and no analytics, and we do not sell data.</p>
      <h2>What we keep</h2>
      <List
        items={[
          <><b>Your account.</b> Your email and, if you sign in with Discord, your ID, name and picture there. If you set a password, it is kept in a form that nobody can read. Also where you sign in from, and with which browser.</>,
          <><b>Your devices.</b> Their name, whether you wear them, pauses, the phone or browser that has the hub on USB, and your PiShock or OpenShock keys, encrypted. Of a hub connected to ConCurrent, its name and the version of its firmware. The Wi-Fi password goes over the cable to the hub and never reaches us.</>,
          <><b>Who you share with.</b> The names you write, permissions, links, API keys and buttons.</>,
          <><b>Notifications.</b> The address your browser gives to receive them, and your language.</>,
          <><b>Use.</b> Who used which device, when, and with what mode, intensity and duration. It is deleted after 30 days.</>,
          <><b>Integrations.</b> The ones you authorise, on which devices and within what limits.</>,
          <><b>The IP address of whoever calls a webhook or registers an integration.</b> For a day at most, to stop abuse.</>,
        ]}
      />
      <p>The heart rate from your band never leaves your phone. Neither does the look you choose.</p>
      <h2>Who else takes part</h2>
      <List
        items={[
          <><b>Cloudflare</b> hosts the app and the database.</>,
          <><b>Clerk</b> keeps the accounts and signs you in. <b>Discord</b> tells it who you are, if you sign in with it.</>,
          <><b>PiShock</b> or <b>OpenShock</b> receive the commands for your device. If you set your own OpenShock server, it gets them. If the hub is connected to ConCurrent, nobody else does.</>,
          <><b>The notification service of your browser</b>, such as Google's, delivers them. They are encrypted, so it cannot read them.</>,
          <><b>GitHub</b> gets a request from the Android app when it looks for new versions.</>,
        ]}
      />
      <p>Some of them are outside the European Union, mostly in the United States.</p>
      <h2>Who sees your data</h2>
      <p>Whoever shares a device with you sees the name they gave you, your permissions and what you send it. The people you invite see your name and the name of your device. An integration you authorise sees the devices you chose and their state, and the owner of the device sees that you authorised it. Whoever runs this server can reach the database to maintain it.</p>
      <h2>For how long</h2>
      <p>Until you delete it. In Your account, under Profile, <b>Delete account</b> deletes your account, your devices and everything of yours at once. Backups of the database last up to 30 days more.</p>
      <h2>Your rights</h2>
      <p>We use your data to give you the service you ask for and to protect it from abuse. You can ask for a copy, correct it, delete it or object by writing to {mail}. You can also complain to the data protection authority of your country.</p>
    </>,
  );

const Terms = ({ mail }: Text) =>
  t(
    <>
      <p>ConCurrent es un mando para aparatos PiShock y OpenShock. Al usarlo aceptas estas condiciones.</p>
      <h2>Quién puede usarlo</h2>
      <p>Personas de 18 años o más.</p>
      <h2>Consentimiento</h2>
      <p>Úsalo solo con quien quiere y mientras quiera. El dueño del aparato decide a quién deja usarlo y con qué límites, y puede quitarlo cuando quiera. No conectes el aparato de otra persona sin su permiso.</p>
      <h2>Lo que no vale</h2>
      <List items={['Usarlo contra la voluntad de alguien.', 'Entrar en cuentas o aparatos ajenos.', 'Atacar o saturar el servicio.']} />
      <p>Podemos cerrar una cuenta que haga algo de esto.</p>
      <h2>El servicio</h2>
      <p>Es gratis y está en beta. Puede fallar, cambiar o dejar de existir. La conexión, PiShock y OpenShock también pueden fallar, y una orden puede llegar tarde o no llegar. Se ofrece tal cual, sin garantías, hasta donde lo permite la ley.</p>
      <p>ConCurrent es un proyecto independiente, sin relación con PiShock, OpenShock ni Discord. Su <a href="https://github.com/SIGTERM-015/ConCurrent">código</a> es libre, con la licencia AGPL-3.0.</p>
      <h2>Irte</h2>
      <p>Puedes eliminar tu cuenta cuando quieras, desde Tu cuenta. Si estas condiciones cambian, cambia la fecha de arriba.</p>
      <h2>Contacto</h2>
      <p>{mail}</p>
    </>,
    <>
      <p>ConCurrent is a remote for PiShock and OpenShock devices. By using it you accept these terms.</p>
      <h2>Who can use it</h2>
      <p>People aged 18 or over.</p>
      <h2>Consent</h2>
      <p>Use it only with someone who wants it, and for as long as they do. The owner of a device decides who may use it and within what limits, and can take that back at any time. Do not connect someone else's device without their permission.</p>
      <h2>What is not allowed</h2>
      <List items={['Using it against someone\'s will.', 'Getting into accounts or devices of others.', 'Attacking or flooding the service.']} />
      <p>We can close an account that does any of this.</p>
      <h2>The service</h2>
      <p>It is free and in beta. It may fail, change or come to an end. The connection, PiShock and OpenShock may fail too, and a command may arrive late or not at all. It is offered as is, without warranties, as far as the law allows.</p>
      <p>ConCurrent is an independent project, not affiliated with PiShock, OpenShock or Discord. Its <a href="https://github.com/SIGTERM-015/ConCurrent">code</a> is free software under the AGPL-3.0 licence.</p>
      <h2>Leaving</h2>
      <p>You can delete your account whenever you want, in Your account. If these terms change, so does the date above.</p>
      <h2>Contact</h2>
      <p>{mail}</p>
    </>,
  );
