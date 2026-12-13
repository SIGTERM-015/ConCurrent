// Clerk through its hosted browser bundle. Loading it from the instance's Frontend API keeps it out of
// our bundle and our lockfile, and it is the version Clerk pairs with that instance.
import type { Auth, Identity } from './index';

type ClerkUser = { firstName: string | null; username: string | null; primaryEmailAddress?: { emailAddress: string } | null };
type ClerkGlobal = {
  load(options?: Record<string, unknown>): Promise<void>;
  user: ClerkUser | null | undefined;
  session: { getToken(): Promise<string | null> } | null | undefined;
  mountSignIn(el: HTMLElement, props?: Record<string, unknown>): void;
  signOut(): Promise<void>;
  addListener(fn: () => void): void;
};
declare global {
  interface Window {
    Clerk?: ClerkGlobal;
  }
}

/** The Frontend API host is the base64 payload of the publishable key, ending in `$`. */
export function frontendApi(publishableKey: string): string {
  const m = /^pk_(test|live)_(.+)$/.exec(publishableKey);
  if (!m) throw new Error('VITE_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key');
  const host = atob(m[2]!).replace(/\$$/, '');
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('VITE_CLERK_PUBLISHABLE_KEY does not encode a host');
  return host;
}

function loadScript(src: string, key: string) {
  return new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.dataset.clerkPublishableKey = key;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Clerk did not load'));
    document.head.append(s);
  });
}

export class ClerkAuth implements Auth {
  readonly kind = 'clerk';
  private constructor(private readonly clerk: ClerkGlobal) {}

  static async start(publishableKey: string): Promise<ClerkAuth> {
    const host = frontendApi(publishableKey);
    await loadScript(`https://${host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, publishableKey);
    const clerk = window.Clerk;
    if (!clerk) throw new Error('Clerk did not start');
    await clerk.load();
    // Sign-in and sign-out change who we are: reload so every screen starts from the new identity.
    let signedIn = !!clerk.user;
    clerk.addListener(() => {
      if (!!clerk.user !== signedIn) {
        signedIn = !!clerk.user;
        location.reload();
      }
    });
    return new ClerkAuth(clerk);
  }

  identity(): Identity | null {
    const u = this.clerk.user;
    if (!u) return null;
    return { name: u.firstName ?? u.username ?? u.primaryEmailAddress?.emailAddress ?? 'Tú', kind: 'member' };
  }
  async token() {
    return (await this.clerk.session?.getToken()) ?? null;
  }
  mountSignIn(el: HTMLElement) {
    this.clerk.mountSignIn(el, {
      appearance: { variables: { colorPrimary: '#421d37', colorBackground: '#f6f0e2', colorText: '#421d37' } },
    });
  }
  signOut() {
    return this.clerk.signOut();
  }
}
