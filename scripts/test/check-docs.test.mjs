import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAll, lacksDocs, lostIn, misplacedIn, unsaidIn } from '../check-docs.mjs';

const files = ['docs/api.md', 'docs/deploy.md', 'apps/web/src/ui/sheet.tsx'];
const lost = (markdown, source = 'docs/api.md') => lostIn(markdown, source, files, () => '# Deploy\n\n## Set `VERSION` & go\n', (path) => path.endsWith('/dist'));

test('the docs of this repository name nothing that is gone', () => assert.deepEqual(checkAll(), []));

test('a file is there by its whole path, its last part or its folder, or is made by a build', () => {
	assert.deepEqual(lost('`apps/web/src/ui/sheet.tsx`, `ui/sheet.tsx`, `sheet.tsx`, `apps/web/src/ui/` and `apps/web/dist`'), []);
	assert.deepEqual(lost('One\n\n`node apps/web/gone.mjs --now`'), ['docs/api.md:3 names apps/web/gone.mjs, which is not there']);
	assert.deepEqual(lost('```sh\nnode scripts/gone.mjs\n```'), ['docs/api.md:2 names scripts/gone.mjs, which is not there']);
	assert.deepEqual(lost('`gone.tsx`'), ['docs/api.md:1 names gone.tsx, which is not there']);
	// A route, a package and a date are no files.
	assert.deepEqual(lost('`/devices/{id}`, `@concurrent/web`, `GET /mcp` and `2027-01-08T12:00:00.000Z`'), []);
});

test('a link goes to a file and a heading that are there', () => {
	assert.deepEqual(lost('[a](deploy.md#set-version--go) [b](../apps/web/src/ui/sheet.tsx) [c](https://example.com/gone.md)'), []);
	assert.deepEqual(lost('[a](gone.md) [b](deploy.md#gone)'), ['docs/api.md:1 links to gone.md, which is not there', 'docs/api.md:1 links to deploy.md#gone, which has no such heading']);
	assert.deepEqual(lost('# Here\n[a](#here) [b](#there)'), ['docs/api.md:2 links to #there, which has no such heading']);
});

test('Markdown is a page of the site, and the index has it', () => {
	const index = '- [Control](guide/control.md): How to send.\n- [API](developers/api.md): Every route.\n';
	assert.deepEqual(misplacedIn(['README.md', 'AGENTS.md', 'CLAUDE.md', 'docs/README.md', 'docs/guide/control.md', 'docs/developers/api.md', 'docs/images/a.webp'], index), []);
	for (const file of ['docs/notes.md', 'packages/core/README.md', 'NOTES.md', 'apps/web/src/ui/pieces.mdx', 'docs/guide/more/control.md'])
		assert.match(misplacedIn([file], index)[0], /^.+ is Markdown out of its place/, file);
	for (const file of ['docs/guide/new.md', 'docs/CONTRIBUTING.md']) assert.deepEqual(misplacedIn([file], index), [`docs/README.md does not list ${file}`]);
});

test('the guide calls each button as the app does', () => {
	const app = "t('Guardar', 'Save'); t('Conectando…', 'Connecting…'); <b>Next</b>";
	assert.deepEqual(unsaidIn('- **Two steps.** Tap **Save**, then **Next**. It says **Connecting**.', 'guide.md', app), []);
	assert.deepEqual(unsaidIn('Tap **Sav** or **Keep**.', 'guide.md', app), ['guide.md says "Sav", which is no text of the app', 'guide.md says "Keep", which is no text of the app']);
});

test('a PR that changes what the app does changes the docs, or says why not', () => {
	const pr = (title, body, ...changed) => lacksDocs({ title, body, files: changed }) === null;
	assert.equal(pr('feat: a button', '', 'apps/web/src/App.tsx'), false);
	assert.equal(pr('fix(web): a button', '', 'apps/web/src/App.tsx'), false);
	assert.equal(pr('refactor!: a route goes', '', 'apps/worker/src/app.ts'), false);
	for (const doc of ['docs/guide/control.md', 'docs/developers/api.md', 'README.md', 'docs/images/control.webp']) assert.equal(pr('feat: a button', '', 'apps/web/src/App.tsx', doc), true, doc);
	assert.equal(pr('feat: a button', '', 'apps/web/src/content.md'), false);
	assert.equal(pr('refactor: a name', '', 'apps/web/src/App.tsx'), true);
	assert.equal(pr('fix: a button', 'It was off.\r\nDocs: the guide never said where it is\r\n', 'apps/web/src/App.tsx'), true);
	assert.equal(pr('fix: a button', 'Docs: none', 'apps/web/src/App.tsx'), false);
});
