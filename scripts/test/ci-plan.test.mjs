import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../ci-plan.sh', import.meta.url));

/**
 * A PR that changes `files`, squashed into `main`, and what the plan says of the push. `ci` is how `ci-ok` ended on the
 * last commit of the PR, `behind` is whether `main` got something else first, and `edited` whether the squash changed more.
 */
function plan({ files = ['apps/worker/src/a.ts'], ci = 'success', behind = false, edited = false, event = 'push', known = true } = {}) {
	const root = mkdtempSync(join(tmpdir(), 'concurrent-ci-plan-'));
	try {
		const cwd = join(root, 'repo');
		const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
		const commit = (paths, text) => {
			for (const path of paths) {
				mkdirSync(join(cwd, dirname(path)), { recursive: true });
				writeFileSync(join(cwd, path), text);
			}
			git('add', '-A');
			git('commit', '-qm', text);
			return git('rev-parse', 'HEAD');
		};
		mkdirSync(cwd);
		git('init', '-q', '-b', 'main');
		git('remote', 'add', 'origin', cwd);
		let before = commit(['README.md'], 'first');
		git('switch', '-qc', 'pr');
		const head = commit(files, 'the change');
		git('switch', '-q', 'main');
		if (behind) before = commit(['other.md'], 'meanwhile');
		git('merge', '-q', '--squash', 'pr');
		if (edited) writeFileSync(join(cwd, 'more.md'), 'more');
		git('add', '-A');
		git('commit', '-qm', 'the change (#1)');
		const sha = git('rev-parse', 'HEAD');

		// `gh` with the answers of the API, after the same --jq filter as the real one.
		const bin = join(root, 'bin');
		mkdirSync(bin);
		const answers = {
			pulls: known ? [{ merge_commit_sha: sha, head: { sha: head } }] : [],
			checks: { check_runs: [{ started_at: '2026-01-01T00:00:00Z', conclusion: 'failure' }, { started_at: '2026-01-02T00:00:00Z', conclusion: ci }] },
		};
		for (const [name, answer] of Object.entries(answers)) writeFileSync(join(bin, `${name}.json`), JSON.stringify(answer));
		writeFileSync(
			join(bin, 'gh'),
			`#!/bin/sh\ncase "$2" in\n*/commits/${sha}/pulls) f=pulls ;;\n*/commits/${head}/check-runs*) f=checks ;;\n*) exit 1 ;;\nesac\nexec jq -r "$4" "${bin}/$f.json"\n`,
		);
		chmodSync(join(bin, 'gh'), 0o755);
		const out = execFileSync('bash', [SCRIPT], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env, PATH: bin + delimiter + process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: 'me/it', GITHUB_SHA: sha, BASE: before },
		});
		return Object.fromEntries(out.trim().split('\n').map((line) => line.split('=')));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test('a squashed PR that passed with the same files is not tested again', () => {
	assert.deepEqual(plan(), { tested: 'true', android: 'false' });
	assert.deepEqual(plan({ files: ['apps/android/app/src/main/a.kt'] }), { tested: 'true', android: 'false' });
});

test('everything runs when the PR did not pass, or what is on main is something else', () => {
	const all = { tested: 'false', android: 'false' };
	assert.deepEqual(plan({ ci: 'failure' }), all);
	assert.deepEqual(plan({ ci: null }), all);
	assert.deepEqual(plan({ behind: true }), all);
	assert.deepEqual(plan({ edited: true }), all);
	assert.deepEqual(plan({ known: false }), all);
});

test('a PR is always tested, with the Android app only when it changes', () => {
	assert.deepEqual(plan({ event: 'pull_request' }), { tested: 'false', android: 'false' });
	assert.deepEqual(plan({ event: 'pull_request', files: ['apps/web/src/App.tsx'] }), { tested: 'false', android: 'false' });
	// Its code, the rules of its offline panel, and the cases that its tests read together with those of the web app.
	for (const file of ['apps/android/app/src/main/a.kt', 'apps/web/src/api/offline.ts', 'apps/web/src/api/hub-device.ts', 'packages/core/test/cases/a.json'])
		assert.deepEqual(plan({ event: 'pull_request', files: [file] }), { tested: 'false', android: 'true' }, file);
});

test('a change to the checks or to the dependencies runs again on main', () => {
	for (const [file, android] of [
		['.github/workflows/ci.yml', 'true'],
		['scripts/ci-plan.sh', 'true'],
		['pnpm-lock.yaml', 'false'],
		['apps/android/app/build.gradle.kts', 'true'],
		['apps/android/gradle/libs.versions.toml', 'true'],
	])
		assert.deepEqual(plan({ files: [file] }), { tested: 'false', android }, file);
});
