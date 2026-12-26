import { render } from 'preact';
import { ApiError, HttpClient, loadConfig, loadInvitation } from './api/client';
import { DemoClient } from './api/demo';
import { explain } from './api/errors';
import { demoAuth, guestAuth, invitationIn, type Auth } from './auth';
import { startClerk } from './auth/clerk';
import { App, Entry, SignIn } from './App';
import { widgetRequest, Widget } from './screens/Widget';
import { applyGrain } from './ui/ink';
import './styles.css';

const root = document.getElementById('app')!;
const open = (auth: Auth, joined?: string) => {
  const api = new HttpClient(auth.token);
  const widget = auth.kind === 'clerk' ? widgetRequest(location.search) : null;
  render(widget ? <Widget api={api} request={widget} /> : <App api={api} auth={auth} joined={joined} />, root);
};
const demo = () => render(<App api={new DemoClient()} auth={demoAuth} />, root);

function fail(error: unknown) {
  console.error(error);
  render(<Entry title="No puedo abrir la puerta" text={explain(error)} retry={() => void start()} />, root);
}

/** A link to accept with an account. Whoever has one gets in at once, and the rest see who invites them first. */
async function join(auth: Auth, id: string) {
  try {
    if (!auth.signedIn()) return render(<SignIn auth={auth} invitation={await loadInvitation(id)} />, root);
    const [device] = await new HttpClient(auth.token).acceptInvitation(id);
    history.replaceState(null, '', '/');
    open(auth, device);
  } catch (error) {
    if (!(error instanceof ApiError) || !(error.code in REFUSED)) return fail(error);
    render(<Entry title={REFUSED[error.code]} text={explain(error)} home />, root);
  }
}
const REFUSED: Record<string, string> = {
  invitation_not_found: 'Esta invitación terminó',
  invitation_used: 'Este enlace ya se usó',
  own_invitation: 'Esta invitación es tuya',
};

async function start() {
  const link = invitationIn(location.pathname);
  if (link?.kind === 'guest') return open(guestAuth(link.token));
  if (new URLSearchParams(location.search).has('demo')) return demo();
  let config;
  try {
    config = await loadConfig();
  } catch (error) {
    // `vite dev` with no Worker behind it. A deployment never falls back to the demo by itself.
    if (import.meta.env.DEV) return demo();
    return fail(error);
  }
  try {
    const { clerkPublishableKey } = config;
    if (!clerkPublishableKey)
      return render(<Entry title="Falta un paso" text="Este ConCurrent todavía no tiene configurado el acceso con Clerk." />, root);
    const auth = await startClerk(clerkPublishableKey);
    if (link) await join(auth, link.id);
    else if (auth.signedIn()) open(auth);
    else render(<SignIn auth={auth} />, root);
  } catch (error) {
    fail(error);
  }
}

applyGrain();
void start();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}
