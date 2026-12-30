// First: the rest reads what it moves.
import './old-names';
import { render } from 'preact';
import { ApiError, HttpClient, loadConfig, loadInvitation } from './api/client';
import { DemoClient } from './api/demo';
import { OfflineClient } from './api/offline';
import { explain } from './api/errors';
import { demoAuth, guestAuth, invitationIn, offlineAuth, type Auth } from './auth';
import { startClerk } from './auth/clerk';
import { App } from './App';
import { canSetUp, noteApp, tellLooks, whereItWaits } from './control/notice';
import { Accept } from './screens/Accept';
import { Legal, legalPage } from './screens/Legal';
import { Authorize } from './screens/Authorize';
import { Cable, cableRequest } from './screens/Cable';
import { HubInApp } from './screens/HubInApp';
import { SignIn } from './screens/SignIn';
import { widgetRequest, Widget } from './screens/Widget';
import { Entry, Failed } from './ui/entry';
import { applyGrain, makeInk } from './ui/ink';
import { language, t } from './ui/language';
import { startSky } from './ui/sky';
import { onTheme, startTheme } from './ui/theme';
import './styles.css';

const root = document.getElementById('app')!;
/** Where an integration sends people to ask them. */
const consent = location.pathname === '/oauth/authorize';
const open = (auth: Auth, joined?: string) => {
  const api = new HttpClient(auth.token);
  if (consent) return render(<Authorize api={api} search={location.search} />, root);
  let cable = auth.kind === 'clerk' ? cableRequest(location.search) : null;
  // Whoever plugs it in because these steps say so goes on with them.
  const steps = cable?.hub.firmware === 'openshock' && canSetUp() ? whereItWaits() : null;
  if (steps) {
    history.replaceState(null, '', '/' + steps);
    cable = null;
  }
  if (cable) return render(<Cable api={api} request={cable} />, root);
  const widget = auth.kind === 'clerk' ? widgetRequest(location.search) : null;
  const button = auth.kind === 'clerk' && new URLSearchParams(location.search).has('button');
  render(widget || button ? <Widget api={api} request={widget} /> : <App api={api} auth={auth} joined={joined} />, root);
};
const demo = () => render(<App api={new DemoClient()} auth={demoAuth} />, root);

function fail(error: unknown) {
  console.error(error);
  render(<Failed title={t('ConCurrent no ha cargado', 'ConCurrent did not load')} error={error} retry={start} />, root);
}

/** A public link opens at once. The other kind needs an account and a tap, and shows who invites until then. */
async function join(code: string) {
  try {
    const invitation = await loadInvitation(code);
    if (invitation.kind === 'guest') return open(guestAuth(code));
    const auth = await account();
    if (!auth) return;
    if (!auth.signedIn()) return render(<SignIn auth={auth} invitation={invitation} />, root);
    const accept = async () => {
      const [device] = await new HttpClient(auth.token).acceptInvitation(code);
      history.replaceState(null, '', '/');
      open(auth, device);
    };
    // Whoever took it before comes back to it, and nothing changes for them. Nobody else can.
    if (invitation.used) return await accept();
    render(<Accept invitation={invitation} onAccept={() => accept().catch((error) => { if (!refused(error)) throw error; })} />, root);
  } catch (error) {
    if (!refused(error)) fail(error);
  }
}
/** Says why a link is of no use. False for anything else, which may go well on another try. */
function refused(error: unknown) {
  if (!(error instanceof ApiError) || !(error.code in REFUSED)) return false;
  render(<Entry title={REFUSED[error.code]} text={explain(error)} home />, root);
  return true;
}
const REFUSED: Record<string, string> = {
  invitation_not_found: t('Invitación terminada', 'Invitation over'),
  invitation_used: t('Enlace ya usado', 'Link already used'),
  own_invitation: t('La invitación es tuya', 'This invitation is yours'),
};

/** Clerk, ready to use. Null when there is none, which is already on the screen. */
async function account(): Promise<Auth | null> {
  let config;
  try {
    config = await loadConfig();
  } catch (error) {
    // `vite dev` with no Worker behind it. A deployment never falls back to the demo by itself.
    if (!import.meta.env.DEV) throw error;
    demo();
    return null;
  }
  if (config.clerkPublishableKey) return startClerk(config.clerkPublishableKey);
  render(<Entry title={t('Falta configurar Clerk', 'Clerk is not set up')} text={t('Sin Clerk nadie puede entrar en este servidor.', 'Nobody can sign in to this server without it.')} />, root);
  return null;
}

async function start() {
  const legal = legalPage();
  if (legal) return render(<Legal page={legal} />, root);
  const code = invitationIn(location.pathname);
  if (code) return join(code);
  if (!consent && new URLSearchParams(location.search).has('demo')) return demo();
  if (!consent) makeInk();
  try {
    const auth = await account();
    if (auth?.signedIn()) open(auth);
    else if (auth) render(<SignIn auth={auth} consent={consent} />, root);
  } catch (error) {
    fail(error);
  }
}

document.documentElement.lang = language;
startTheme();
startSky();
applyGrain();
// The pages that the app carries: the one that sets up the hub on its cable, and the panel for when there is no network. They ask
// nobody for anything.
if (window.concurrentCable) render(<HubInApp cable={window.concurrentCable} />, root);
else if (window.concurrentHub) render(<App api={new OfflineClient(window.concurrentHub)} auth={offlineAuth} />, root);
else {
  noteApp();
  const tell = () => void tellLooks().catch(console.error);
  tell();
  onTheme(tell);
  void start();
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
  }
}
