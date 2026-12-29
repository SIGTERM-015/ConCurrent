import { GrantSchema, OWNER_GRANT, type Grant, type Invitation, type PersonView } from '@concurrent/core';

// Permissions on two levels. `members.policy` is the general one of a person in a space, and `grants` has a row for each device
// that they may use. One that is not its `own` follows the general one: its `policy` is a copy, with the pause of that device
// alone added. Every statement here writes both together, so whoever checks a command reads one row and knows nothing of this.
//
// `members.paused` holds a person back on every device of an owner, so it is the same in all the spaces of that owner. No grant
// is written for it, and each still says what it said once that is over. Whoever reads one reads `counting`, which has it.

export const pausedIn = (policy: string) => `json_extract(${policy},'$.paused') IS 1`;
/** Null for one without an end. */
export const hasEnded = (policy: string) => `julianday(json_extract(${policy},'$.expiresAt')) <= julianday('now')`;
const pausedToo = (policy: string, when: string) => `CASE WHEN ${when} THEN json_set(${policy},'$.paused',json('true')) ELSE ${policy} END`;
/** A grant as D1 keeps it. */
export const readGrant = (policy: string) => GrantSchema.parse(JSON.parse(policy));
/** Whether whoever has the grant `g` is held back everywhere. */
const isOff = (g: string) => `(SELECT paused FROM members WHERE spaceId=${g}.spaceId AND userId=${g}.userId)=1`;
/** The policy that counts for the grant `g`. */
export const counting = (g: string) => pausedToo(`${g}.policy`, isOff(g));
const answered = (policy: string | null) => (policy === null ? null : readGrant(policy));
/** What somebody may do on a device, before what its owner set there for everyone. Null without a grant. */
export const grantOf = async (db: D1Database, deviceId: string, userId: string) =>
  answered(await db.prepare(`SELECT ${counting('g')} AS policy FROM grants g WHERE g.deviceId=? AND g.userId=?`).bind(deviceId, userId).first<string>('policy'));

/** Whether a grant is held back on its device alone, not by the general one. */
const HELD = `CASE WHEN grants.own=1 THEN ${pausedIn('grants.policy')} ELSE grants.paused END`;

/** The rows of a person in all the spaces of an owner. */
const theirs = (owner: string, user: string) => `userId=${user} AND spaceId IN (SELECT id FROM spaces WHERE ownerId=${owner})`;
/** Whether each grant of theirs is paused by itself. One that has ended does not count, and without any other this is null. */
const eachPaused = (owner: string, user: string) => `(SELECT MIN(${pausedIn('policy')}) FROM grants WHERE ${theirs(owner, user)} AND ${hasEnded('policy')} IS NOT 1)`;
/**
 * Goes before somebody gets a device that is new to them, or one that had ended. Whoever can use none, also because each was
 * paused by itself, cannot use that one either.
 */
const staysOff = (owner: string, user: string) =>
  `UPDATE members SET paused=1 WHERE ${theirs(owner, user)} AND (${eachPaused(owner, user)} OR EXISTS (SELECT 1 FROM members WHERE ${theirs(owner, user)} AND paused=1))`;
const ownerOf = (space: string) => `(SELECT ownerId FROM spaces WHERE id=${space})`;

/**
 * Holds somebody back on every device of an owner, or lets them on again where they were not paused by itself before. When that
 * is nowhere, everywhere. Answers with their devices, or null when there is no such person.
 */
export async function holdPerson(db: D1Database, ownerId: string, userId: string, paused: boolean) {
  const rows = theirs('?1', '?2');
  const lift = `policy=json_remove(policy,'$.paused')`;
  const each = `${rows} AND ${eachPaused('?1', '?2')}`;
  const [members, devices] = (
    await db.batch<{ deviceId: string }>(
      [
        ...(paused ? [] : [`UPDATE members SET ${lift} WHERE ${each}`, `UPDATE grants SET ${lift},paused=0 WHERE ${each}`]),
        `UPDATE members SET paused=${Number(paused)} WHERE ${rows}`,
        `SELECT deviceId FROM grants WHERE ${rows}`,
      ].map((sql) => db.prepare(sql).bind(ownerId, userId)),
    )
  ).slice(-2);
  return members!.meta.changes ? devices!.results.map(({ deviceId }) => deviceId) : null;
}

type Where = { spaceId: string; deviceId: string; userId: string };
/** Goes after letting somebody on one device. If they were held back everywhere, they still are on the others, each by itself from then on. */
function onlyThere(db: D1Database, { spaceId, deviceId, userId }: Where) {
  const rows = `${theirs(ownerOf('?1'), '?3')} AND EXISTS (SELECT 1 FROM grants g WHERE g.deviceId=?2 AND g.userId=?3 AND NOT ${pausedIn('g.policy')})`;
  return [`UPDATE grants SET policy=json_set(policy,'$.paused',json('true')),paused=1-own WHERE ${rows} AND deviceId<>?2 AND ${isOff('grants')}`, `UPDATE members SET paused=0 WHERE ${rows}`].map((sql) =>
    db.prepare(sql).bind(spaceId, deviceId, userId),
  );
}
/** `staysOff`, for one device. */
const staysOffThere = (db: D1Database, { spaceId, deviceId, userId }: Where) =>
  db.prepare(`${staysOff(ownerOf('?1'), '?3')} AND NOT EXISTS (SELECT 1 FROM grants WHERE deviceId=?2 AND userId=?3 AND ${hasEnded('policy')} IS NOT 1)`).bind(spaceId, deviceId, userId);

/** Sets the general one, and what follows it. Answers with the devices that changed, or null when there is no such person. */
export async function setGeneral(db: D1Database, spaceId: string, userId: string, grant: Grant) {
  const policy = JSON.stringify(grant);
  const [, person, followers] = await db.batch<{ deviceId: string }>([
    db.prepare(`${staysOff(ownerOf('?1'), '?2')} AND EXISTS (SELECT 1 FROM members WHERE spaceId=?1 AND userId=?2 AND ${hasEnded('policy')})`).bind(spaceId, userId),
    db.prepare('UPDATE members SET policy=?3 WHERE spaceId=?1 AND userId=?2').bind(spaceId, userId, policy),
    db.prepare(`UPDATE grants SET policy=${pausedToo('?3', 'paused=1')} WHERE spaceId=?1 AND userId=?2 AND own=0 RETURNING deviceId`).bind(spaceId, userId, policy),
  ]);
  return person!.meta.changes ? followers!.results.map(({ deviceId }) => deviceId) : null;
}

/**
 * Gives a device a permission of its own. Changes nothing when there is no such person, which the last of these says. While they
 * are held back everywhere the grant that was read says so, and comes back like that: it is no pause of this device.
 */
export const setOwn = (db: D1Database, where: Where, grant: Grant) => [
  staysOffThere(db, where),
  db
    .prepare(
      `INSERT INTO grants(spaceId,deviceId,userId,policy,own) SELECT spaceId,?,userId,?,1 FROM members WHERE spaceId=? AND userId=?
      ON CONFLICT(deviceId,userId) DO UPDATE SET policy=CASE WHEN ${isOff('grants')} AND NOT ${pausedIn('grants.policy')} THEN json_remove(excluded.policy,'$.paused') ELSE excluded.policy END,own=1,paused=0`,
    )
    .bind(where.deviceId, JSON.stringify(grant), where.spaceId, where.userId),
];

/** `policy` held back, when the parameter `paused` is 1, or let on again. */
export const pausedAs = (policy: string, paused: string) => `CASE WHEN ${paused}=1 THEN json_set(${policy},'$.paused',json('true')) ELSE json_remove(${policy},'$.paused') END`;
/** The permissions of their own that an invitation has, each after `change`. Null without any. */
export const ownOf = (change: (policy: string) => string) => `(SELECT json_group_object(key,json(${change('value')})) FROM json_each(invitations.payload,'$.own'))`;
/** Runs all of these or none, and answers with the grant of the one at `i`. */
const policyAt = async (db: D1Database, i: number, statements: D1PreparedStatement[]) => answered((await db.batch<{ policy: string }>(statements))[i]!.results[0]?.policy ?? null);
/** Makes a device follow the general one, also one that they could not use. A pause stays unless `paused` says. Null without a general one. */
export const follow = (db: D1Database, where: Where, paused: boolean | undefined) =>
  policyAt(db, 1, [
    staysOffThere(db, where),
    db
      .prepare(
        `INSERT INTO grants(spaceId,deviceId,userId,policy,own,paused)
        SELECT spaceId,?2,userId,${pausedToo('policy', '?4=1')},0,COALESCE(?4,0) FROM members WHERE spaceId=?1 AND userId=?3 AND policy IS NOT NULL
        ON CONFLICT(deviceId,userId) DO UPDATE SET policy=${pausedToo('excluded.policy', `COALESCE(?4,${HELD})`)},own=0,paused=COALESCE(?4,${HELD})
        RETURNING ${paused === false ? 'policy' : counting('grants') + ' AS policy'}`,
      )
      .bind(where.spaceId, where.deviceId, where.userId, paused === undefined ? null : Number(paused)),
    ...(paused === false ? onlyThere(db, where) : []),
  ]);
/** Holds them back on one device alone, or lets them go on there as far as the general one does. Null when they cannot use it. */
export const hold = (db: D1Database, where: Where, paused: boolean) =>
  policyAt(db, 0, [
    db
      .prepare(
        `UPDATE grants SET paused=CASE WHEN own=1 THEN 0 ELSE ?4 END,
        policy=CASE WHEN ?4=1 THEN json_set(policy,'$.paused',json('true')) WHEN own=1 THEN json_remove(policy,'$.paused')
          ELSE (SELECT m.policy FROM members m WHERE m.spaceId=grants.spaceId AND m.userId=grants.userId) END
        WHERE spaceId=?1 AND deviceId=?2 AND userId=?3 RETURNING policy`,
      )
      .bind(where.spaceId, where.deviceId, where.userId, Number(paused)),
    ...(paused ? [] : onlyThere(db, where)),
  ]);

/** An invitation as it was read, and `open`, the devices that it still opens. */
export type Offer = { id: string; payload: string; invitation: Invitation; open: string[] };
/**
 * Gives somebody what an invitation says, all of it or, when it changed since it was read or somebody took it, nothing and false.
 *
 * A link never changes a limit that they have, unless that one has ended. The general one it sets when there is none, or when
 * it has ended. Then the devices that followed that one and are not in the link stay as they were: ended. A device of the link
 * follows the general one when that says what the link says, and gets its own otherwise. So on each device they have what the
 * owner wrote in a link for that device, in whatever order they open them. Only the owner ends a pause: also a device that is
 * new to somebody whose general one is paused begins paused, and whoever is held back on all that they have still is.
 */
export async function accept(db: D1Database, userId: string, { id, payload, invitation, open }: Offer): Promise<boolean> {
  const { name = null, grant, own = {} } = invitation;
  const general = JSON.stringify(grant);
  const devices = JSON.stringify(Object.fromEntries(open.map((device) => [device, own[device] ?? null])));
  // Everything counts on this until the last statement, and a batch is one transaction.
  const offered = 'SELECT spaceId FROM invitations WHERE id=?2 AND payload=?3 AND revoked=0 AND accepted=0';
  const results = await db.batch([
    db.prepare('INSERT OR IGNORE INTO users(id) VALUES (?)').bind(userId),
    db.prepare(`INSERT OR IGNORE INTO members(spaceId,userId,name) SELECT spaceId,?1,?4 FROM (${offered})`).bind(userId, id, payload, name),
    db.prepare(staysOff(ownerOf(`(${offered})`), '?1')).bind(userId, id, payload),
    db
      .prepare(
        `UPDATE grants SET own=1,paused=0 WHERE own=0 AND userId=?1 AND spaceId IN (${offered}) AND deviceId NOT IN (SELECT key FROM json_each(?4))
        AND ${hasEnded('(SELECT m.policy FROM members m WHERE m.spaceId=grants.spaceId AND m.userId=grants.userId)')}`,
      )
      .bind(userId, id, payload, devices),
    db
      .prepare(`UPDATE members SET policy=${pausedToo('?4', pausedIn('policy'))} WHERE userId=?1 AND spaceId IN (${offered}) AND (policy IS NULL OR ${hasEnded('policy')})`)
      .bind(userId, id, payload, general),
    db
      .prepare(
        `INSERT INTO grants(spaceId,deviceId,userId,policy,own)
        SELECT spaceId,deviceId,?1,CASE WHEN follows THEN general ELSE ${pausedToo('here', pausedIn('general'))} END,1-follows FROM (
          SELECT d.spaceId,d.id AS deviceId,COALESCE(l.value,?4) AS here,m.policy AS general,
          l.value IS NULL AND json_remove(m.policy,'$.paused')=json_remove(?4,'$.paused') AND (${pausedIn('m.policy')} OR NOT ${pausedIn('?4')}) AS follows
          FROM json_each(?5) l JOIN devices d ON d.id=l.key JOIN members m ON m.spaceId=d.spaceId AND m.userId=?1 WHERE d.spaceId IN (${offered})
        ) WHERE true
        ON CONFLICT(deviceId,userId) DO UPDATE SET policy=${pausedToo('excluded.policy', pausedIn('grants.policy'))},own=excluded.own,paused=CASE WHEN excluded.own=1 THEN 0 ELSE ${HELD} END
        WHERE ${hasEnded('grants.policy')}`,
      )
      .bind(userId, id, payload, general, devices),
    db.prepare('UPDATE invitations SET accepted=1,acceptedBy=?1 WHERE id=?2 AND payload=?3 AND revoked=0 AND accepted=0').bind(userId, id, payload),
  ]);
  return results.at(-1)!.meta.changes > 0;
}

/** Whether the owner chose to tell someone when they put the device on, and what that person says to it. */
export type Told = { told: number | null; takes: number | null };
export const answerOf = ({ told, takes }: Told) => ({ told: told === 1, takes: takes === null ? null : takes === 1 });
export const untold = answerOf({ told: null, takes: null });

/** Everyone in a space, and what each may do on its devices. */
export async function peopleOf(db: D1Database, spaceId: string): Promise<PersonView[]> {
  type Person = { userId: string; name: string | null; policy: string | null; ownerId: string; reachable: number };
  type Lent = { deviceId: string } & ({ userId: string; policy: string; own: number; told: number; takes: number | null } | { userId: null });
  const [members, lent] = (await db.batch([
    db
      .prepare(
        `SELECT m.userId,m.name,m.policy,s.ownerId,EXISTS(SELECT 1 FROM pushes WHERE userId=m.userId) AS reachable
        FROM members m JOIN spaces s ON s.id=m.spaceId WHERE m.spaceId=? ORDER BY m.userId`,
      )
      .bind(spaceId),
    db
      .prepare(
        `SELECT d.id AS deviceId,g.userId,${counting('g')} AS policy,g.own,g.told,g.takes FROM devices d LEFT JOIN grants g ON g.deviceId=d.id
        WHERE d.spaceId=? ORDER BY d.id`,
      )
      .bind(spaceId),
  ])) as [D1Result<Person>, D1Result<Lent>];
  const all = [...new Set(lent.results.map((row) => row.deviceId))];
  const byPerson = new Map<string, PersonView['devices']>();
  for (const row of lent.results) {
    if (row.userId === null) continue;
    const devices = byPerson.get(row.userId) ?? [];
    byPerson.set(row.userId, devices);
    devices.push({ deviceId: row.deviceId, grant: readGrant(row.policy), own: row.own === 1, ...answerOf(row) });
  }
  return members.results.map(({ userId, name, policy, ownerId, reachable }) => {
    const who = { userId, name, reachable: reachable === 1 };
    if (userId === ownerId) return { ...who, kind: 'owner', grant: OWNER_GRANT, devices: all.map((device) => ({ deviceId: device, grant: OWNER_GRANT, own: false, ...untold })) };
    return { ...who, kind: userId.startsWith('webhook:') ? 'webhook' : 'member', grant: answered(policy), devices: byPerson.get(userId) ?? [] };
  });
}

/** What people know the owner of a space by. */
export const ownerNameOf = (db: D1Database, spaceId: string) =>
  db
    .prepare('SELECT m.name FROM spaces s JOIN members m ON m.spaceId=s.id AND m.userId=s.ownerId WHERE s.id=?')
    .bind(spaceId)
    .first<string>('name');
