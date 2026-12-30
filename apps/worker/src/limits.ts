/** Counts one hit in the current minute and says whether the key is still under `limit`. Past it nothing is written any more. */
export async function underLimit(db: D1Database, key: string, limit: number, now: number) {
  const window = Math.floor(now / 60_000);
  const count = await db
    .prepare(
      `INSERT INTO rate_limits(key,window,count) VALUES (?,?,1)
      ON CONFLICT(key,window) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`,
    )
    .bind(key, window, limit)
    .first<number>('count');
  if (count === 1)
    await db.prepare('DELETE FROM rate_limits WHERE window<?').bind(window - 1).run();
  return count !== null;
}

/** Something that was done `count` times as of `at`, and is forgotten one by one. */
export type Debt = { count: number; at: number };
/** How many of them still count, when one is forgotten every `everyMs`. */
export const owed = ({ count, at }: Debt, everyMs: number) => Math.max(0, count - (Date.now() - at) / everyMs);

/** What each person may do `burst` times at once, and from then on once every `everyMs`. `save` keeps it over a restart. */
export class Allowance {
  #used = new Map<string, Debt>();

  constructor(private readonly burst: number, private readonly everyMs: number, private readonly save: (used: Map<string, Debt>) => void) {}

  restore(used: Map<string, Debt> | undefined) {
    if (used) this.#used = used;
  }
  /** Whether they may once more, which then counts. */
  take(person: string) {
    for (const [one, debt] of this.#used) if (!owed(debt, this.everyMs)) this.#used.delete(one);
    const before = this.#used.get(person);
    const count = (before ? owed(before, this.everyMs) : 0) + 1;
    if (count > this.burst) return false;
    this.#used.set(person, { count, at: Date.now() });
    this.save(this.#used);
    return true;
  }
}
