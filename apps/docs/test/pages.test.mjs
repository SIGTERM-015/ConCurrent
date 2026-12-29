import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexOf } from '../site.mjs';
import { withDiagrams } from '../src/lib/diagrams.mjs';
import { linksToPages, toPage } from '../src/lib/pages.mjs';

const README = `# ConCurrent

A remote.

More about it.

## Guide

### Use it

- [Control](guide/control.md): How to send.

## Developers

### Build on it

- [API](developers/api.md): Every route.
- [Conduct](CODE_OF_CONDUCT.md): How to behave.
`;
const index = indexOf(README);

test('the index says which pages there are, in two halves', () => {
	assert.deepEqual(index.home, { title: 'ConCurrent', tagline: 'A remote.' });
	assert.deepEqual(index.sections.map(({ label, folder, groups }) => [label, folder, groups.map((group) => [group.label, group.pages.map((page) => page.id)])]), [
		['Guide', 'guide', [['Use it', ['guide/control']]]],
		['Developers', 'developers', [['Build on it', ['developers/api', 'developers/code-of-conduct']]]],
	]);
});

test('links between files are links between pages, and the rest of the repository is on GitHub', () => {
	const links = (text) => linksToPages(text, 'guide/control.md');
	assert.equal(links('[a](sharing.md#set-limits) and [b](../developers/api.md)'), '[a](/nightly/guide/sharing/#set-limits) and [b](/nightly/developers/api/)');
	assert.equal(links('[home](../README.md), [rules](../../AGENTS.md)'), '[home](/nightly/), [rules](https://github.com/SIGTERM-015/ConCurrent/blob/main/AGENTS.md)');
	assert.equal(links('[c](../CODE_OF_CONDUCT.md#scope)'), '[c](/nightly/developers/code-of-conduct/#scope)');
	const same = '[a](#here) [b](https://example.com/a.md) ![c](../images/c.webp)\n```md\n[d](sharing.md)\n```';
	assert.equal(links(same), same);
});

test('a link to the server leads to the one of this version, but where the two are told apart', () => {
	const links = (text) => linksToPages(text, 'guide/devices.md');
	assert.equal(
		links('Open [concurrent.sigterm.vodka](https://concurrent.sigterm.vodka) or the [demo](https://concurrent.sigterm.vodka/?demo).'),
		'Open [nightly.concurrent.sigterm.vodka](https://nightly.concurrent.sigterm.vodka) or the [demo](https://nightly.concurrent.sigterm.vodka/?demo).',
	);
	const same = '| [stable](https://concurrent.sigterm.vodka) | [nightly](https://nightly.concurrent.sigterm.vodka) |\n[docs](https://docs.concurrent.sigterm.vodka/llms.txt)';
	assert.equal(links(same), same);
});

test('a page takes its title from the file and its description from the index, which has to know it', () => {
	assert.deepEqual(toPage('# Control\n\nHold it.\n', 'guide/control.md', index), {
		id: 'guide/control',
		body: 'Hold it.\n',
		data: { title: 'Control', description: 'How to send.', editUrl: 'https://github.com/SIGTERM-015/ConCurrent/edit/main/docs/guide/control.md' },
	});
	assert.match(toPage(README, 'README.md', index).body, /^More about it\./);
	assert.throws(() => toPage('# New\n\nText\n', 'guide/new.md', index), /does not have "New"/);
	assert.throws(() => toPage('# Controls\n\nText\n', 'guide/control.md', index), /does not have "Controls"/);
});

test('a diagram is a picture that asks nobody for anything, across and down', () => {
	const html = withDiagrams('Before\n\n```mermaid\nflowchart LR\n  a[You] -- internet --> b[Hub]\n```\n\n```js\nlet x;\n```\n');
	assert.match(html, /^Before\n\n<figure class="diagram"><div class="across"><svg .*<\/svg><\/div><div class="down"><svg .*<\/svg><\/div><\/figure>\n\n```js\nlet x;\n```\n$/);
	for (const text of ['You', 'internet', 'Hub']) assert.equal(html.split(`>${text}<`).length, 3);
	assert.doesNotMatch(html, /googleapis|@import|<style|<script/);
	const names = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
	assert.equal(new Set(names).size, names.length);
	for (const [, id] of html.matchAll(/url\(#([^)]+)\)/g)) assert.ok(names.includes(id), id);
});
