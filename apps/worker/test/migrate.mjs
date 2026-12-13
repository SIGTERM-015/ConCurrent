import { readdir, readFile } from 'node:fs/promises';

/** Applies every migration in order. Triggers hold semicolons inside BEGIN..END, so those are kept whole. */
export async function migrate(db) {
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = (await readFile(new URL(file, dir), 'utf8')).replace(/^--.*$/gm, '');
    const statements = sql
      .match(/\s*(?:CREATE TRIGGER[\s\S]*?END;|[^;]+;)/g)
      .map((s) => s.trim())
      .filter((s) => s !== ';');
    await db.batch(statements.map((s) => db.prepare(s)));
  }
}
