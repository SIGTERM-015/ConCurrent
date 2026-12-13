import { render } from 'preact';
import { DemoClient, HttpClient } from './api/client';
import { startAuth } from './auth';
import { App, SignIn } from './App';
import { applyGrain } from './ui/ink';
import './styles.css';

const env = { apiBase: import.meta.env.VITE_API_BASE || '', clerkKey: import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || undefined };
const root = document.getElementById('app')!;

applyGrain();

startAuth(env, location.pathname).then(
  (auth) => {
    if (!auth.identity()) return render(<SignIn auth={auth} />, root);
    const api = env.apiBase ? new HttpClient(() => auth.token(), env.apiBase) : new DemoClient();
    render(<App api={api} auth={auth} />, root);
  },
  () => {
    root.textContent = 'No se pudo iniciar sesión. Recarga la página.';
  },
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js'));
}
