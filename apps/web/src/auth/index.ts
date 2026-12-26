// Who is using the app, and the bearer token the API client sends.

export interface Auth {
  readonly kind: 'clerk' | 'guest' | 'demo';
  signedIn(): boolean;
  /** `fresh` skips any cached token. */
  token(fresh?: boolean): Promise<string | null>;
  /** Show the sign-in UI inside `el`. Only Clerk has one. */
  mountSignIn?(el: HTMLDivElement): void;
  signOut(): Promise<void>;
}

/** A guest token carries its grant, so it runs to several hundred characters. */
const GUEST_PATH = /^\/g\/([A-Za-z0-9._~-]{8,4096})\/?$/;

/** The guest token in a path like /g/<token>, or null. */
export function guestToken(pathname: string): string | null {
  return GUEST_PATH.exec(pathname)?.[1] ?? null;
}

const leave = async () => location.assign('/');

export const demoAuth: Auth = {
  kind: 'demo',
  signedIn: () => true,
  token: async () => null,
  signOut: leave,
};

export const guestAuth = (token: string): Auth => ({
  kind: 'guest',
  signedIn: () => true,
  token: async () => token,
  signOut: leave,
});
