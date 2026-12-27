import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { assemble } from '../scripts/assemble.mjs';

let dir;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'docs-'))));
afterEach(() => rmSync(dir, { recursive: true }));

function site(name, files) {
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name, file)), { recursive: true });
		writeFileSync(join(dir, name, file), text);
	}
	return join(dir, name);
}
const read = (file) => readFileSync(join(dir, 'out', file), 'utf8');

test('stable is at the root and nightly under it', () => {
	const stable = site('stable', { 'api/index.html': 'stable api' });
	const nightly = site('nightly', { 'api/index.html': 'nightly api', 'new/index.html': 'only in nightly' });
	assemble({ out: join(dir, 'out'), nightly, stable });
	assert.equal(read('api/index.html'), 'stable api');
	assert.equal(read('nightly/api/index.html'), 'nightly api');
	assert.equal(read('nightly/new/index.html'), 'only in nightly');
	assert.equal(existsSync(join(dir, 'out/new')), false);
});

test('without a stable release the root leads to nightly', () => {
	const nightly = site('nightly', { 'index.html': 'home', 'using/control/index.html': 'control', 'llms.txt': 'for agents', '404.html': 'lost', '_astro/a.css': 'css' });
	assemble({ out: join(dir, 'out'), nightly });
	assert.match(read('using/control/index.html'), /url=\/nightly\/using\/control\/"/);
	assert.match(read('index.html'), /url=\/nightly\/"/);
	assert.equal(read('llms.txt'), 'for agents');
	assert.equal(read('404.html'), 'lost');
	assert.equal(existsSync(join(dir, 'out/_astro')), false);
	assert.equal(read('nightly/_astro/a.css'), 'css');
});
