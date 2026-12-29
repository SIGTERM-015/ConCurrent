import { readdir, readFile } from 'node:fs/promises';
import { splitSqlStatements } from '../../../scripts/setup-local.mjs';

const dir = new URL('../migrations/', import.meta.url);
/** Applies every migration in order, or only the one with this name. */
export async function migrate(db, only) {
  for (const file of only ? [only] : (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort())
    await db.batch(splitSqlStatements(await readFile(new URL(file, dir), 'utf8')).map((sql) => db.prepare(sql)));
}
