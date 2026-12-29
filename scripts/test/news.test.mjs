import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyOf, inputFrom, newsIn, wordsOf } from '../news.mjs';
import { notesFor } from '../release.mjs';

const one = { en: { title: 'USB or Wi-Fi', text: 'Choose the way to each device.' }, es: { title: 'USB o Wi-Fi', text: 'Elige por dónde va cada aparato.' } };
const release = { version: '0.2.0', prevTag: 'v0.1.0', changes: ['feat: two ways (#7)', 'test: more'], appFrom: 'v0.1.0' };

test('the notes begin with the news, and the list of changes folds under them', () => {
	const notes = notesFor(release, [one]);
	assert.match(notes, /^- \*\*USB or Wi-Fi\.\*\* Choose the way to each device\.\n\n<details>\n<summary>Every change since v0\.1\.0<\/summary>\n\n- feat: two ways \(#7\)\n- test: more\n\n<\/details>\n\nThe Android app has not changed/);
	assert.match(notesFor(release), /^Changes since v0\.1\.0:\n\n- feat: two ways \(#7\)\n- test: more\n\nThe Android app/);
});

test('an answer is taken only when all of it can be shown as it is', () => {
	const answer = (change) => JSON.stringify({ news: [{ ...one, en: { ...one.en, ...change } }] });
	assert.deepEqual(newsIn(JSON.stringify({ news: [one] })), [one]);
	assert.deepEqual(newsIn('{"news":[]}'), []);
	for (const text of ['See https://example.com', 'Ask @someone', '[here](x)', '<b>Now</b>', 'Two\nlines', '', 'long '.repeat(50), null]) assert.throws(() => newsIn(answer({ text })), undefined, String(text));
	assert.throws(() => newsIn(JSON.stringify({ news: Array(8).fill(one) })));
	assert.throws(() => newsIn(JSON.stringify({ news: [{ en: one.en }] })));
	assert.throws(() => newsIn('I cannot'));
});

test('the app gets the releases with something to say, the newest first', () => {
	const before = [{ version: '0.1.0', on: '2026-12-01', news: [one] }];
	assert.deepEqual(historyOf({ version: '0.2.0', on: '2026-12-29', news: [one] }, before).map((r) => r.version), ['0.2.0', '0.1.0']);
	assert.deepEqual(historyOf({ version: '0.2.0', on: '2026-12-29', news: [] }, before), before);
	// Run again.
	assert.equal(historyOf({ version: '0.1.0', on: '2026-12-29', news: [one] }, before).length, 1);
	assert.equal(historyOf({ version: 'x', on: '2026-12-29', news: [one] }, Array.from({ length: 30 }, (_, i) => ({ version: String(i) }))).length, 20);
});

test('the model reads each pull request and the words of the app', () => {
	const input = inputFrom(['feat: two ways (#7)', 'chore: no number'], (number) => `<!-- a note -->Body of ${number}`, wordsOf(`t('Acceso', 'Access') + t("Novedades", 'What’s new') + t(\`x\`, 'y')`));
	assert.equal(input, '# feat: two ways (#7)\nBody of 7\n\n# chore: no number\n\n\n# Words of the app\nAccess = Acceso\nWhat’s new = Novedades');
});
