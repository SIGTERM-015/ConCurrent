import { WARNING, type DriverCommand } from '@concurrent/core';
import type { Env } from './access';
import type { Actor } from './auth';
import { namesOf } from './codes';
import { phonesOf, wake } from './push';

/** Someone acting on a device. `socket` is null for plain requests. */
export type Client = { device: string; actor: Actor; socket: string | null };
/** One row of the history: an output, for as long as its mode stays the same. */
export type Use = {
  /** Null until it is written. */
  row: number | null;
  mode: DriverCommand['mode'];
  /** The level it began at, and the highest it went. */
  from: number;
  peak: number;
  since: number;
};
/** An output, as far as the history goes. */
type Felt = {
  client: Client;
  endsAt: number;
  sentAt: number;
  /** The warning that arrived, and that no shock followed. */
  warned: { at: number; intensity: number; spaceId: string } | null;
  use: Use | null;
  logged?: Promise<void>;
};

/** Many uses in a row wake the phones only this often. Each of them reads the device, which may also ask its provider. */
const TELL_EVERY_MS = 10_000;
export const who = ({ actor }: Client) =>
  actor.kind === 'device_key'
    ? 'member:' + actor.userId
    : actor.kind === 'guest'
      ? `guest:${namesOf(actor)[0]}:${actor.visitor}`
      : actor.kind + ':' + actor.id;
const auditActor = (client: Client) =>
  client.actor.kind === 'device_key'
    ? 'device_key:' + client.actor.id + ':' + client.actor.userId
    : client.actor.kind === 'integration'
      ? `integration:${client.actor.id}:${client.actor.name}:${client.actor.userId}`
      : who(client);
/** The same as an earlier release wrote it: with the code of a link from before. */
const auditActorBefore = (client: Client) => (client.actor.kind === 'guest' ? `guest:${client.actor.id}:${client.actor.visitor}` : auditActor(client));
/** What `auditActor` wrote for the person `id`, an SQL parameter, also through their keys and integrations. */
const actedBy = (id: string) => `(actor='member:' || ${id} OR ((actor LIKE 'device_key:%' OR actor LIKE 'integration:%') AND substr(actor, -length(${id}) - 1)=':' || ${id}))`;

/** The privacy page says it: apps/web/src/screens/Legal.tsx. */
export const HISTORY_MS = 30 * 86_400_000;
/**
 * D1 cuts a query or a batch off after 30 seconds and undoes it, and asks to delete about a thousand rows at a time
 * (https://developers.cloudflare.com/d1/platform/limits/). So what is erased here stays erased when the rest fails.
 */
const ROWS = 1000;
/** How many rows are looked at, and erased at most, in one go where no index helps. */
const LOOKED_AT = 5000;
/** The clocks of a session and of whoever erases may differ, by less than this. */
const CLOCKS_MS = 60_000;
/** For a `where` with an index and one `?`. It leaves what is written meanwhile, or somebody who goes on using a device would keep it here. */
async function erase(db: D1Database, where: string, value: string | number) {
  const some = db.prepare(`DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE ${where} LIMIT ${ROWS})`).bind(value);
  while ((await some.run()).meta.changes >= ROWS);
}
export const forgetOld = (db: D1Database, now: number) => erase(db, 'at<?', now - HISTORY_MS);
/**
 * Erases the use of devices that are about to be deleted. Like the next one, it answers with the statement for what was written
 * meanwhile, which goes in one batch with whatever deletes them: `log` writes nothing of what is gone.
 */
export async function forgetDevices(db: D1Database, ids: string[]) {
  for (const id of ids) await erase(db, 'deviceId=?', id);
  return db.prepare('DELETE FROM audit_log WHERE deviceId IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids));
}
/** The same for a person: the use of what is theirs, and what they did anywhere. No index helps with that, so it goes through all of it. */
export async function forgetPerson(db: D1Database, userId: string) {
  const mine = 'SELECT id FROM spaces WHERE ownerId=?1';
  const where = `(spaceId IN (${mine}) OR deviceId IN (SELECT id FROM devices WHERE spaceId IN (${mine})) OR ${actedBy('?1')})`;
  const began = Date.now();
  const { first, last } = (await db.prepare('SELECT (SELECT MIN(id) FROM audit_log) AS first,(SELECT MAX(id) FROM audit_log) AS last').first<{ first: number | null; last: number | null }>())!;
  for (let from = first ?? 1; from <= (last ?? 0); from += LOOKED_AT) await db.prepare(`DELETE FROM audit_log WHERE id>=?2 AND id<?3 AND ${where}`).bind(userId, from, from + LOOKED_AT).run();
  // By its time, because the id of an erased row may be given again.
  return db.prepare(`DELETE FROM audit_log WHERE at>=?2 AND ${where}`).bind(userId, began - CLOCKS_MS);
}

/** Writes what one device felt, and wakes the phones that show it. */
export class History {
  /** When the phones were last told of a use, and the timer that tells them of the ones since. */
  #toldAt = 0;
  #telling: ReturnType<typeof setTimeout> | undefined;

  /** `later` keeps the session awake until its work is done, and `simulated` says whether nothing real is there now. */
  constructor(private readonly env: Env, private readonly later: (work: Promise<unknown>) => void, private readonly simulated: () => boolean) {}

  get #outcome() {
    return this.simulated() ? 'simulated' : 'sent';
  }

  /** A pulse reached the device. A new mode is a new use, so nobody can hide a shock behind a vibration. */
  note(out: Felt, spaceId: string, { mode, intensity }: DriverCommand, left: number) {
    const { client, use: before, logged } = out;
    if (before?.mode === mode) return void (before.peak = Math.max(before.peak, intensity));
    const use: Use = (out.use = { row: null, mode, from: intensity, peak: intensity, since: out.sentAt });
    // How long a hold takes is known when it ends.
    const command = { mode, intensity, ...(client.socket === null && { durationMs: left }) };
    const outcome = this.#outcome;
    out.logged = (async () => {
      await logged;
      if (before) await this.#endUse(client, before, use.since);
      use.row = await this.log(client, spaceId, command, outcome);
      this.#tellPhones(client.device);
    })();
  }

  /** Ends the use of an output that was just taken off. */
  async settle(out: Felt, sending: Promise<unknown> | undefined) {
    const ended = Math.min(Date.now(), out.endsAt);
    // The answer to a pulse still on its way may begin the use, or raise it.
    await sending;
    await out.logged;
    const { use, warned } = out;
    if (use) await this.#endUse(out.client, use, warned?.at ?? ended);
    // They let go before the shock, and what was felt last is the warning.
    if (warned) await this.log(out.client, warned.spaceId, { mode: 'vibrate', intensity: warned.intensity, durationMs: WARNING.durationMs }, this.#outcome);
    if (warned || (use && use.peak > use.from)) this.#tellPhones(out.client.device);
  }

  /** Writes how high it went and how long it took. Its row may have been erased, and the id be of another one by now. */
  async #endUse(client: Client, { row, mode, peak, since }: Use, ended: number) {
    if (row === null) return;
    const command = { mode, intensity: peak, durationMs: Math.max(0, ended - since) };
    try {
      await this.env.DB.prepare('UPDATE audit_log SET command=? WHERE id=? AND deviceId=? AND actor IN (?,?)').bind(JSON.stringify(command), row, client.device, auditActor(client), auditActorBefore(client)).run();
    } catch (error) {
      console.error('audit_log', error);
    }
  }

  /** The notification says who used the device last. The first use shows at once, and the last of many soon after. */
  #tellPhones(device: string) {
    if (this.#telling !== undefined) return;
    const tell = () => {
      this.#telling = undefined;
      this.#toldAt = Date.now();
      this.later(phonesOf(this.env, device).then((phones) => wake(this.env, phones)).catch((error) => console.error('push', error)));
    };
    const early = this.#toldAt + TELL_EVERY_MS - Date.now();
    if (early > 0) this.#telling = setTimeout(tell, early);
    else tell();
  }

  /** Answers with the row, or null without one: nothing is written of a device or a person that is gone. Losing one must never break an output or a stop. */
  async log(client: Client, spaceId: string, command: object, outcome: string): Promise<number | null> {
    const { actor } = client;
    const person = actor.kind === 'member' ? actor.id : actor.kind === 'guest' ? null : actor.userId;
    try {
      const { meta } = await this.env.DB.prepare(
        `INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome,app,who,name) SELECT ?1,?2,?3,?4,?5,?6,?7,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.kind') WHEN ?8=s.ownerId THEN 'owner' ELSE 'member' END,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.name') ELSE m.name END
        FROM devices d LEFT JOIN spaces s ON s.id=?2 LEFT JOIN members m ON m.spaceId=?2 AND m.userId=?8 LEFT JOIN invitations i ON i.id IN (?9,?10)
        WHERE d.id=?3 AND (?8 IS NULL OR ?8 LIKE 'webhook:%' OR EXISTS (SELECT 1 FROM users WHERE id=?8))`,
      )
        .bind(Date.now(), spaceId, client.device, auditActor(client), JSON.stringify(command), outcome, actor.kind === 'integration' ? actor.name : null, person, ...(actor.kind === 'guest' ? namesOf(actor) : [null, null]))
        .run();
      return meta.changes ? meta.last_row_id : null;
    } catch (error) {
      console.error('audit_log', error);
      return null;
    }
  }
}
