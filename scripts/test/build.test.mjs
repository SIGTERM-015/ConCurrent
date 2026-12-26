import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyWorkerOutput } from '../build.mjs';

function withTempDir(fn) {
	const dir = mkdtempSync(join(tmpdir(), 'concurrent-build-test-'));
	try {
		return fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('verifyWorkerOutput passes when both the Worker bundle and web index.html exist', () => {
	withTempDir((root) => {
		const out = join(root, 'apps/worker/.cloudflare/output/v1/workers/default');
		mkdirSync(join(out, 'bundle'), { recursive: true });
		mkdirSync(join(out, 'assets'), { recursive: true });
		writeFileSync(join(out, 'bundle/index.js'), 'export default {};\n');
		writeFileSync(join(out, 'assets/index.html'), '<!doctype html><title>ConCurrent</title>\n');
		const found = verifyWorkerOutput(root);
		assert.equal(found.bundle, join(out, 'bundle/index.js'));
		assert.equal(found.indexHtml, join(out, 'assets/index.html'));
	});
});

test('verifyWorkerOutput fails when web assets index.html is missing', () => {
	withTempDir((root) => {
		const out = join(root, 'apps/worker/.cloudflare/output/v1/workers/default');
		mkdirSync(join(out, 'bundle'), { recursive: true });
		writeFileSync(join(out, 'bundle/index.js'), 'export default {};\n');
		assert.throws(() => verifyWorkerOutput(root), /web assets.*index\.html/i);
	});
});

test('verifyWorkerOutput fails when the Worker bundle is missing', () => {
	withTempDir((root) => {
		const out = join(root, 'apps/worker/.cloudflare/output/v1/workers/default');
		mkdirSync(join(out, 'assets'), { recursive: true });
		writeFileSync(join(out, 'assets/index.html'), '<!doctype html>\n');
		assert.throws(() => verifyWorkerOutput(root), /Worker bundle.*index\.js/i);
	});
});
