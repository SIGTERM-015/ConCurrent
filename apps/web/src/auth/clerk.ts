// Clerk through its hosted browser bundles, as its JavaScript quickstart loads them. Since v6 the forms ship
// apart from the SDK. Both come from the instance's own address, which pairs their versions.
import type { Auth } from './index';
import { language } from '../ui/language';
import { color } from '../ui/theme';

type ClerkGlobal = {
  load(options: { ui: { ClerkUI: unknown }; localization: unknown }): Promise<void>;
  isSignedIn: boolean;
  user: { id: string; primaryEmailAddress?: { emailAddress: string } | null; delete(): Promise<void> } | null | undefined;
  session: { getToken(options?: { skipCache?: boolean }): Promise<string | null> } | null | undefined;
  mountSignIn(el: HTMLDivElement, props: Record<string, unknown>): void;
  signOut(): Promise<void>;
  /** What the hooks of its React package open. Nothing public opens it without React. */
  __internal_openReverification(props: { level: 'first_factor'; afterVerification(): void; afterVerificationCancelled(): void }): void;
  addListener(fn: () => void): void;
};
declare global {
  interface Window {
    Clerk?: ClerkGlobal;
    __internal_ClerkUICtor?: unknown;
  }
}

/** The Frontend API host is the base64 payload of the publishable key, ending in `$`. */
export function frontendApi(publishableKey: string): string {
  const payload = /^pk_(?:test|live)_(.+)$/.exec(publishableKey)?.[1];
  if (!payload) throw new Error('Not a Clerk publishable key');
  const host = atob(payload).replace(/\$$/, '');
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('The Clerk publishable key does not encode a host');
  return host;
}

function loadScript(src: string, publishableKey?: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.crossOrigin = 'anonymous';
    if (publishableKey) script.dataset.clerkPublishableKey = publishableKey;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`${src} did not load`));
    };
    document.head.append(script);
  });
}

const who = (clerk: ClerkGlobal) => (clerk.isSignedIn ? (clerk.user?.id ?? null) : null);

export async function startClerk(publishableKey: string): Promise<Auth> {
  const npm = `https://${frontendApi(publishableKey)}/npm`;
  const [localization] = await Promise.all([
    // The form comes in English. Without this it still works.
    language === 'es' && import('@clerk/localizations/es-ES').then(({ esES }) => ({
      ...esES,
      // Their Spanish has no text for the combined form yet.
      signIn: { ...esES.signIn, start: { ...esES.signIn?.start, titleCombined: 'Tu cuenta' } },
    }), () => undefined),
    loadScript(`${npm}/@clerk/ui@1/dist/ui.browser.js`),
    loadScript(`${npm}/@clerk/clerk-js@6/dist/clerk.browser.js`, publishableKey),
  ]);
  const clerk = window.Clerk;
  if (!clerk) throw new Error('Clerk did not start');
  await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor }, localization: localization || undefined });

  // Another person, or nobody: start again so nothing of the last one stays on screen.
  const started = who(clerk);
  clerk.addListener(() => {
    if (who(clerk) === started) return;
    // The sign-in form keeps its own steps in the hash.
    if (started === null) history.replaceState(null, '', location.pathname + location.search);
    location.reload();
  });

  return {
    kind: 'clerk',
    name: clerk.user?.primaryEmailAddress?.emailAddress,
    signedIn: () => started !== null,
    token: async (fresh = false) => (await clerk.session?.getToken({ skipCache: fresh })) ?? null,
    mountSignIn: (el) =>
      clerk.mountSignIn(el, {
        routing: 'hash',
        withSignUp: true,
        // Back to where they were going, such as choosing what a widget sends.
        fallbackRedirectUrl: location.pathname + location.search,
        signUpFallbackRedirectUrl: location.pathname + location.search,
        appearance: {
          variables: {
            colorPrimary: color('ink'),
            colorPrimaryForeground: color('paper'),
            colorBackground: color('paper'),
            colorForeground: color('ink'),
            colorMutedForeground: color('muted'),
            colorNeutral: color('ink'),
            colorInput: color('paper'),
            colorInputForeground: color('ink'),
            colorDanger: color('accent'),
            fontFamily: "'Helvetica Neue', Arial, 'Liberation Sans', sans-serif",
            borderRadius: '8px',
          },
        },
      }),
    signOut: () => clerk.signOut(),
    confirm: () =>
      new Promise((resolve) =>
        clerk.__internal_openReverification({ level: 'first_factor', afterVerification: () => resolve(true), afterVerificationCancelled: () => resolve(false) }),
      ),
    deleteAccount: async () => clerk.user?.delete(),
  };
}
