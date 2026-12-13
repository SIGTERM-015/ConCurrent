// Who is using the app, and the bearer token the API client sends.
// Clerk when a publishable key is configured, a guest invitation token on /g/<token>, local demo otherwise.

export type Identity = { name: string; kind: 'member' | 'guest' | 'demo' };

export interface Auth {
  readonly kind: 'clerk' | 'guest' | 'demo';
  /** Null while signed out. */
  identity(): Identity | null;
  token(): Promise<string | null>;
  /** Show the sign-in UI inside `el`. Only Clerk has one. */
  mountSignIn?(el: HTMLElement): void;
  signOut(): Promise<void>;
}

export const GUEST_PATH = /^\/g\/([A-Za-z0-9._~-]{8,512})\/?$/;

/** The guest token in a path like /g/<token>, or null. */
export function guestToken(pathname: string): string | null {
  return GUEST_PATH.exec(pathname)?.[1] ?? null;
}

class DemoAuth implements Auth {
  readonly kind = 'demo';
  identity(): Identity {
    return { name: 'Tú', kind: 'demo' };
  }
  async token() {
    return null;
  }
  async signOut() {}
}

class GuestAuth implements Auth {
  readonly kind = 'guest';
  constructor(private readonly bearer: string) {}
  identity(): Identity {
    return { name: 'Invitado', kind: 'guest' };
  }
  async token() {
    return this.bearer;
  }
  async signOut() {
    location.assign('/');
  }
}

/** Pick the auth for this page load. Guest links skip Clerk entirely. */
export async function startAuth(env: { clerkKey?: string | undefined }, pathname: string): Promise<Auth> {
  const guest = guestToken(pathname);
  if (guest) return new GuestAuth(guest);
  if (env.clerkKey) {
    const { ClerkAuth } = await import('./clerk');
    return ClerkAuth.start(env.clerkKey);
  }
  return new DemoAuth();
}
