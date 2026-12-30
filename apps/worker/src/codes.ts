import { invitationCode } from '@concurrent/core';
import { hmac } from '@concurrent/integrations';
import type { Env } from './access';
import type { Actor } from './auth';
import { seal, signingSecret, unseal } from './credentials';

// The code of an invitation is all that it takes to use a link or a key, so nothing that is stored has it in clear. The id of its
// row is an HMAC of the code, by which it is found, and the code is sealed there for its owner to copy. The id opens nothing.
//
// The id of one from before is the code itself. So whoever looks for one asks for both names, and finds it before and after its id
// changes, also from a session or a page that has the old one.

const isCode = (text: string) => invitationCode(text) === text;
/** The secret signs for webhooks too. Each use has a text of its own, so what is made for one is of no use in the other. */
export const idOf = async (env: Env, code: string) => hmac(signingSecret(env), 'concurrent:invitation:' + code);

/** Finds an invitation by its names, which are the first two parameters. */
export const NAMED = 'id IN (?1,?2)';
/** The id that it has from now on, and the one that it may still have. */
export type Names = [id: string, before: string];
/**
 * For whoever has the code. Null for anything else, also an id: whoever reads the database knows the ids. A server without a good
 * secret has only invitations from before, and those go on.
 */
export const byCode = async (env: Env, code: string): Promise<Names | null> => (isCode(code) ? [await idOf(env, code).catch(() => code), code] : null);
/** For its owner, who has the id that it had when they asked. */
export const byId = async (env: Env, id: string): Promise<Names> => (await byCode(env, id)) ?? [id, id];

type Guest = Extract<Actor, { kind: 'guest' }>;
export const namesOf = ({ id, hash = id }: Guest): Names => [hash, id];
/** Somebody that the release before let in, who comes without the hash. In a deploy its Worker still answers for a while, and a session outlives it. */
export async function withHash(env: Env, actor: Actor): Promise<Actor> {
  if (actor.kind !== 'guest' || actor.hash) return actor;
  const [hash] = await byId(env, actor.id);
  return hash === actor.id ? actor : { ...actor, hash };
}

/** The same for what a session keeps by person: `guest:<code>`, or with a word before that says what is counted. */
export async function withHashes<T>(env: Env, kept: Map<string, T>) {
  const named = async (key: string) => {
    const [, before, id] = /^((?:\w+ )?guest:)(.+)$/.exec(key) ?? [];
    return id ? before + (await byId(env, id))[0] : key;
  };
  return new Map(await Promise.all([...kept].map(async ([key, value]) => [await named(key), value] as const)));
}

const contextOf = (id: string) => 'invitation:' + id;
export const sealCode = (env: Env, id: string, code: string) => seal(env.CREDENTIALS_KEY, contextOf(id), code);
/** Null when it was sealed with another key. It works as before, and nobody can copy it any more. */
export const codeOf = async (env: Env, { id, sealed }: { id: string; sealed: string | null }) =>
  isCode(id) ? id : sealed && (await unseal(env.CREDENTIALS_KEY, contextOf(id), sealed).catch(() => null));
