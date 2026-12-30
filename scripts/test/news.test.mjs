import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyOf, inputFrom, newsIn, wordsOf } from '../news.mjs';
import { notesFor } from '../release.mjs';

const one = { en: { title: 'USB or Wi-Fi', text: 'Choose the way to each device.' }, es: { title: 'USB o Wi-Fi', text: 'Elige por dónde va cada aparato.' } };
const release = { version: '0.2.0', tag: 'v0.2.0', prevTag: 'v0.1.0', changes: ['feat: two ways (#7)', 'test: more', 'fix: a rare thing (#8)', 'perf: quicker (#9)'], appFrom: null };
const pull = (title, author, number) => `* ${title} by @${author} in https://github.com/me/it/pull/${number}`;
const changelog = `## What's Changed\n${pull('feat: two ways', 'ana', 7)}\n${pull('fix: a rare thing', 'leo', 8)}\n${pull('perf: quicker', 'ana', 9)}\n\n## New Contributors\n* @leo made their first contribution in https://github.com/me/it/pull/8\n`;
const links = '[Android app](https://github.com/SIGTERM-015/ConCurrent/releases/download/v0.2.0/concurrent-0.2.0.apk) · [Run your own](https://docs.concurrent.sigterm.vodka/guide/deploy/)';

test('the notes say how much changed and what is new, and the whole list folds under it', () => {
	assert.equal(
		notesFor(release, { news: [one], told: [7] }, changelog),
		`**v0.2.0** · 3 changes from 2 contributors\n\n- **USB or Wi-Fi.** Choose the way to each device.\n\n### Plus 2 more fixes and improvements.\n\n<details>\n<summary>Full changelog</summary>\n\n${changelog.trim()}\n\n</details>\n\n${links}`,
	);
	assert.match(notesFor(release, { news: [one], told: [7, 8] }, changelog), /\n\n### Plus 1 more fix or improvement\.\n\n/);
	assert.doesNotMatch(notesFor(release, { news: [one], told: [7, 8, 9] }, changelog), /Plus/);
});

test('without news the list is open, and without the one of GitHub it is that of the commits', () => {
	assert.equal(notesFor(release, undefined, changelog), `**v0.2.0** · 3 changes from 2 contributors\n\n${changelog.trim()}\n\n${links}`);
	assert.equal(notesFor(release), `**v0.2.0** · 4 changes\n\n- feat: two ways (#7)\n- test: more\n- fix: a rare thing (#8)\n- perf: quicker (#9)\n\n${links}`);
	assert.match(notesFor({ ...release, prevTag: null, changes: [] }), /^\*\*v0\.2\.0\*\* · First release\n\n\[Android app\]/);
});

test('an app that did not change is downloaded from the release that has it', () => {
	assert.match(notesFor({ ...release, version: '0.2.0-nightly.20261230.9', appFrom: 'v0.2.0-nightly.20261229.8' }), /\/releases\/download\/v0\.2\.0-nightly\.20261229\.8\/concurrent-0\.2\.0-nightly\.20261229\.8\.apk\) · \[Run your own\]\(https:\/\/docs\.concurrent\.sigterm\.vodka\/nightly\/guide\/deploy\/\)$/);
});

test('an answer is taken only when all of it can be shown as it is', () => {
	const answer = (change) => JSON.stringify({ news: [{ ...one, en: { ...one.en, ...change } }] });
	assert.deepEqual(newsIn(JSON.stringify({ news: [{ ...one, from: [7, 8] }, { ...one, from: [8] }] })), { news: [one, one], told: [7, 8] });
	assert.deepEqual(newsIn('{"news":[]}'), { news: [], told: [] });
	for (const text of ['See https://example.com', 'See HTTP://example.com', 'See Https://example.com', 'See www.example.com', 'See WWW.Example.com', 'Ask @someone', '[here](x)', '<b>Now</b>', 'Two\nlines', '', 'long '.repeat(50), null]) assert.throws(() => newsIn(answer({ text })), undefined, String(text));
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
