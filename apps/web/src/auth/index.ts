// Who is using the app, and the bearer token the API client sends.
import { GUEST_PREFIX, invitationCode } from '@concurrent/core';

export interface Auth {
  readonly kind: 'clerk' | 'guest' | 'demo' | 'offline';
  /** What the person knows the account by. */
  readonly name?: string | undefined;
  signedIn(): boolean;
  /** `fresh` skips any cached token. */
  token(fresh?: boolean): Promise<string | null>;
  /** Show the sign-in UI inside `el`. Only Clerk has one. */
  mountSignIn?(el: HTMLDivElement): void;
  signOut(): Promise<void>;
  /** Asks for a code by email before the account can be deleted. False when they leave it. Only Clerk has these two. */
  confirm?(): Promise<boolean>;
  deleteAccount?(): Promise<void>;
}

/** The code of the invitation in a path like /g/<code>, or null. */
export const invitationIn = (pathname: string): string | null => invitationCode(/^\/g\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '');

/** Where a typed code or a pasted link to this same site leads, or null. */
export function invitationPath(typed: string, origin: string): string | null {
  const text = typed.trim();
  const url = text.includes('/') ? URL.parse(text.includes('://') ? text : 'https://' + text) : null;
  const code = url ? url.origin === origin && invitationIn(url.pathname) : invitationCode(typed);
  return code ? '/g/' + code : null;
}

const leave = async () => location.assign('/');

export const demoAuth: Auth = {
  kind: 'demo',
  signedIn: () => true,
  token: async () => null,
  signOut: leave,
};

/** The owner, on the phone that has the hub on its cable. Nobody else gets to that page. */
export const offlineAuth: Auth = { ...demoAuth, kind: 'offline' };

/** Everyone with a public link has the same code, so each browser adds an id of its own. */
export const guestAuth = (code: string, token = `${GUEST_PREFIX}${code}_${crypto.randomUUID()}`): Auth => ({
  kind: 'guest',
  signedIn: () => true,
  token: async () => token,
  signOut: leave,
});
