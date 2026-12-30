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
