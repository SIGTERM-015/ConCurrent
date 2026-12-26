import { render } from 'preact';
import { HttpClient, loadConfig } from './api/client';
import { DemoClient } from './api/demo';
import { explain } from './api/errors';
import { demoAuth, guestAuth, guestToken, type Auth } from './auth';
import { startClerk } from './auth/clerk';
import { App, Entry, SignIn } from './App';
import { widgetRequest, Widget } from './screens/Widget';
import { applyGrain } from './ui/ink';
import './styles.css';

const root = document.getElementById('app')!;
const open = (auth: Auth) => {
  const api = new HttpClient(auth.token);
  const widget = auth.kind === 'clerk' ? widgetRequest(location.search) : null;
  render(widget ? <Widget api={api} request={widget} /> : <App api={api} auth={auth} />, root);
};
const demo = () => render(<App api={new DemoClient()} auth={demoAuth} />, root);

function fail(error: unknown) {
  console.error(error);
  render(<Entry title="No puedo abrir la puerta" text={explain(error)} retry={() => void start()} />, root);
}

async function start() {
  const guest = guestToken(location.pathname);
  if (guest) return open(guestAuth(guest));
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
    if (auth.signedIn()) open(auth);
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
