import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { splitSqlStatements } from '../setup-local.mjs';

const dir = new URL('../../apps/worker/migrations/', import.meta.url);
/** The ones before it ran on every server, and are not written again. */
const FIRST = '0026';
/** What takes away or changes something that the Worker of before may count on. `ON UPDATE` is of a foreign key. */
const TAKES_AWAY = /\b(?:DROP|RENAME|DELETE\s+FROM|REPLACE\s+INTO)\b|(?<!\bON\s+)\bUPDATE\b/i;
const NOTE = /^-- Old Worker: (?:\S+ +){2,}\S/m;

/** The statements of a migration that need a note and have none. */
function unexplainedIn(sql) {
	if (NOTE.test(sql)) return [];
	// In one go, because there may be a quote in a comment and a comment in quotes.
	const bare = sql.replace(/--.*$|\/\*[^]*?\*\/|'(?:[^']|'')*'/gm, (found) => (found.startsWith("'") ? "''" : ''));
	return splitSqlStatements(bare).filter((statement) => TAKES_AWAY.test(statement)).map((statement) => statement.replace(/\s+/g, ' '));
}

test('a migration that takes something away says why the Worker of before can live with it', () => {
	const wrong = readdirSync(dir)
		.filter((file) => file.endsWith('.sql') && file >= FIRST)
		.flatMap((file) => unexplainedIn(readFileSync(new URL(file, dir), 'utf8')).map((statement) => `${file}: ${statement}`));
	assert.deepEqual(
		wrong,
		[],
		'The Worker of before runs on the new schema during every deploy, and after going back to a release. Do it in a later release, when no Worker uses it, or say why it can live with this, in a line of the migration that begins with "-- Old Worker: ". See docs/developers/releases.md, Migrations.',
	);
});

test('only what takes something away needs the note', () => {
	for (const sql of [
		'DROP TABLE a;',
		'drop index a;',
		'ALTER TABLE a DROP COLUMN b;',
		'ALTER TABLE a RENAME COLUMN b TO c;',
		'DELETE FROM a WHERE b = 1;',
		'UPDATE a SET b = 1;',
		'INSERT OR REPLACE INTO a VALUES (1);',
		'ALTER TABLE a ADD COLUMN b TEXT;\nUPDATE a SET b = c;',
		"-- The owner's\nDROP TABLE a; -- and nobody else's",
	]) {
		assert.equal(unexplainedIn(sql).length, 1, sql);
		assert.deepEqual(unexplainedIn(`-- What it is for.\n-- Old Worker: it never reads this column.\n${sql}`), [], sql);
		assert.equal(unexplainedIn(`-- Old Worker: fine\n${sql}`).length, 1, sql);
	}
	for (const sql of [
		'CREATE TABLE a (b TEXT REFERENCES c(id) ON DELETE CASCADE ON UPDATE CASCADE);',
		'ALTER TABLE a ADD COLUMN updated INTEGER;',
		"-- UPDATE a later\nINSERT INTO a VALUES ('DROP it; now', replace(b, 'x', 'y')); -- DELETE FROM a",
	])
		assert.deepEqual(unexplainedIn(sql), [], sql);
});
