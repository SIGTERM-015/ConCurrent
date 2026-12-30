import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyLocalMigrations, ensureDevVars } from '../setup-local.mjs';

const WORKER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../apps/worker');

function withTempDir(fn) {
	const dir = mkdtempSync(join(tmpdir(), 'concurrent-setup-test-'));
	try {
		return fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('ensureDevVars creates valid random local secrets when missing and is idempotent', () => {
	withTempDir((dir) => {
		const target = join(dir, '.dev.vars');
		const first = ensureDevVars(target);
		assert.deepEqual(first.added, ['GUEST_TOKEN_SECRET', 'CREDENTIALS_KEY']);
		const content = readFileSync(target, 'utf8');
		const vars = Object.fromEntries(
			content
				.trim()
				.split('\n')
				.map((line) => {
					const idx = line.indexOf('=');
					return [line.slice(0, idx), line.slice(idx + 1)];
				}),
		);
		assert.ok(Buffer.byteLength(vars.GUEST_TOKEN_SECRET, 'utf8') >= 32);
		assert.equal(Buffer.from(vars.CREDENTIALS_KEY, 'base64').length, 32);

		const second = ensureDevVars(target);
		assert.deepEqual(second.added, []);
		assert.equal(readFileSync(target, 'utf8'), content);
	});
});

test('ensureDevVars preserves existing values and fills only blank or missing keys', () => {
	withTempDir((dir) => {
		const target = join(dir, '.dev.vars');
		writeFileSync(target, 'GUEST_TOKEN_SECRET=my-existing-secret-longer-than-32-bytes!\nCREDENTIALS_KEY=\nCLERK_PUBLISHABLE_KEY=pk_test_keep\n');
		const res = ensureDevVars(target);
		assert.deepEqual(res.added, ['CREDENTIALS_KEY']);
		const content = readFileSync(target, 'utf8');
		assert.match(content, /^GUEST_TOKEN_SECRET=my-existing-secret-longer-than-32-bytes!$/m);
		assert.match(content, /^CLERK_PUBLISHABLE_KEY=pk_test_keep$/m);
		const credLine = content.split('\n').find((l) => l.startsWith('CREDENTIALS_KEY='));
		assert.equal(Buffer.from(credLine.slice('CREDENTIALS_KEY='.length), 'base64').length, 32);
	});
});

test('applyLocalMigrations applies all SQL migrations once and skips them on a second run', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'concurrent-migrate-test-'));
	try {
		const persistRoot = join(dir, 'state', 'v3');
		const expected = ['0001_spaces.sql', '0002_connections.sql', '0003_webhooks.sql', '0004_keys.sql', '0005_invitation_links.sql', '0006_invitation_codes.sql', '0007_paused_devices.sql', '0008_worn_devices.sql', '0009_worn_notices.sql', '0010_tell_people.sql', '0011_answers.sql', '0012_oauth.sql', '0013_history.sql', '0014_warning.sql', '0015_cable.sql', '0016_ways.sql', '0017_general_grants.sql', '0018_new_api_keys.sql', '0019_general_warning.sql', '0020_mcp_programs.sql', '0021_shocker_model.sql', '0022_keys_left_behind.sql', '0023_hubs.sql', '0024_paused_people.sql', '0025_hub_new_tokens.sql', '0026_hub_tokens_end.sql', '0027_history_by_time.sql', '0028_invitation_codes_sealed.sql'];
		const first = await applyLocalMigrations({ workerDir: WORKER_DIR, persistRoot });
		assert.deepEqual(first.applied, expected);
		assert.deepEqual(first.skipped, []);

		const second = await applyLocalMigrations({ workerDir: WORKER_DIR, persistRoot });
		assert.deepEqual(second.applied, []);
		assert.deepEqual(second.skipped, expected);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
