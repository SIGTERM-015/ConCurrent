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

/** What an invitation link opens: a guest's own token, or the id of an invitation to accept with an account. */
export type InvitationLink = { kind: 'guest'; token: string } | { kind: 'member'; id: string };

/** A guest token carries its grant, so it runs to several hundred characters. */
const LINK_PATH = /^\/g\/([A-Za-z0-9._~-]{8,4096})\/?$/;
const MEMBER_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The invitation in a path like /g/<token>, or null. */
export function invitationIn(pathname: string): InvitationLink | null {
  const token = LINK_PATH.exec(pathname)?.[1];
  if (!token) return null;
  return MEMBER_ID.test(token) ? { kind: 'member', id: token } : { kind: 'guest', token };
}

/** The path of a pasted link to this same site, or null. */
export function invitationPath(pasted: string, origin: string): string | null {
  const url = URL.parse(pasted.trim());
  return url?.origin === origin && invitationIn(url.pathname) ? url.pathname : null;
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
