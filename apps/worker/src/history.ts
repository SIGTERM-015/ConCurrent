import { WARNING, type DriverCommand } from '@concurrent/core';
import type { Env } from './access';
import type { Actor } from './auth';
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

/** Many uses in a row wake the phones only this often. Each of them reads the device, which also asks its provider. */
const TELL_EVERY_MS = 10_000;
export const who = ({ actor }: Client) =>
  actor.kind === 'device_key'
    ? 'member:' + actor.userId
    : actor.kind === 'guest'
      ? `guest:${actor.id}:${actor.visitor}`
      : actor.kind + ':' + actor.id;
const auditActor = (client: Client) =>
  client.actor.kind === 'device_key'
    ? 'device_key:' + client.actor.id + ':' + client.actor.userId
    : client.actor.kind === 'integration'
      ? `integration:${client.actor.id}:${client.actor.name}:${client.actor.userId}`
      : who(client);
/** What `auditActor` wrote for the person `id`, an SQL parameter, also through their keys and integrations. */
export const actedBy = (id: string) => `(actor='member:' || ${id} OR ((actor LIKE 'device_key:%' OR actor LIKE 'integration:%') AND substr(actor, -length(${id}) - 1)=':' || ${id}))`;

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
      if (before) await this.#endUse(before, use.since);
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
    if (use) await this.#endUse(use, warned?.at ?? ended);
    // They let go before the shock, and what was felt last is the warning.
    if (warned) await this.log(out.client, warned.spaceId, { mode: 'vibrate', intensity: warned.intensity, durationMs: WARNING.durationMs }, this.#outcome);
    if (warned || (use && use.peak > use.from)) this.#tellPhones(out.client.device);
  }

  /** Writes how high it went and how long it took. */
  async #endUse({ row, mode, peak, since }: Use, ended: number) {
    if (row === null) return;
    const command = { mode, intensity: peak, durationMs: Math.max(0, ended - since) };
    try {
      await this.env.DB.prepare('UPDATE audit_log SET command=? WHERE id=?').bind(JSON.stringify(command), row).run();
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

  /** Answers with the row. Losing one must never break an output or a stop. */
  async log(client: Client, spaceId: string, command: object, outcome: string): Promise<number | null> {
    const { actor } = client;
    const person = actor.kind === 'member' ? actor.id : actor.kind === 'guest' ? null : actor.userId;
    try {
      const { meta } = await this.env.DB.prepare(
        `INSERT INTO audit_log(at,spaceId,deviceId,actor,command,outcome,app,who,name) SELECT ?1,?2,?3,?4,?5,?6,?7,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.kind') WHEN ?8=s.ownerId THEN 'owner' ELSE 'member' END,
        CASE WHEN ?8 IS NULL THEN json_extract(i.payload,'$.name') ELSE m.name END
        FROM (SELECT 1) LEFT JOIN spaces s ON s.id=?2 LEFT JOIN members m ON m.spaceId=?2 AND m.userId=?8 LEFT JOIN invitations i ON i.id=?9`,
      )
        .bind(Date.now(), spaceId, client.device, auditActor(client), JSON.stringify(command), outcome, actor.kind === 'integration' ? actor.name : null, person, actor.id)
        .run();
      return meta.last_row_id;
    } catch (error) {
      console.error('audit_log', error);
      return null;
    }
  }
}
