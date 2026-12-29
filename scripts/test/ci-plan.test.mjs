import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, posix } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/ci-plan.sh');
const ALL = ['check', 'worker', 'web', 'e2e', 'android'];

/**
 * The jobs that run for a PR that changes `files`, or for the push that squashes it into `main`.
 *
 * `ci` is how `ci-ok` ended on the last commit of the PR, `behind` whether `main` got something else first, `edited`
 * whether the squash changed more, and `known` whether GitHub says which PR it was. `red` are the files of a commit that
 * failed on `main` just before, and with `green` false nothing ever passed there.
 */
function plan(files, { event = 'pull_request', ci = 'success', behind = false, edited = false, known = true, red = [], green = true } = {}) {
	const root = mkdtempSync(join(tmpdir(), 'concurrent-ci-plan-'));
	try {
		const cwd = join(root, 'repo');
		const bin = join(root, 'bin');
		mkdirSync(cwd);
		mkdirSync(bin);
		const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
		const answer = (name, value) => writeFileSync(join(bin, `${name}.json`), JSON.stringify(value));
		const commit = (paths, text, conclusion) => {
			for (const path of paths) {
				mkdirSync(join(cwd, dirname(path)), { recursive: true });
				writeFileSync(join(cwd, path), text);
			}
			git('add', '-A');
			git('commit', '-qm', text);
			const sha = git('rev-parse', 'HEAD');
			// The last run is the one that counts.
			answer(`checks-${sha}`, { check_runs: [{ started_at: '2026-01-02T00:00:00Z', conclusion }, { started_at: '2026-01-01T00:00:00Z', conclusion: conclusion === 'success' ? 'failure' : 'success' }] });
			return sha;
		};
		git('init', '-q', '-b', 'main');
		git('remote', 'add', 'origin', cwd);
		commit(['first.txt'], 'first', green ? 'success' : 'failure');
		if (red.length > 0) commit(red, 'red', 'failure');
		git('switch', '-qc', 'pr');
		const head = commit(files, 'the change', ci);
		git('switch', '-q', 'main');
		if (behind) commit(['apps/android/meanwhile.kt'], 'meanwhile', 'success');
		if (event === 'pull_request') git('merge', '-q', '--no-ff', '--no-edit', 'pr');
		else {
			git('merge', '-q', '--squash', 'pr');
			if (edited) writeFileSync(join(cwd, 'more.txt'), 'more');
			git('add', '-A');
			git('commit', '-qm', 'the change (#1)');
		}
		const sha = git('rev-parse', 'HEAD');
		answer(`pulls-${sha}`, known ? [{ merge_commit_sha: sha, head: { sha: head } }] : []);

		// `gh` with the answers of the API, after the same --jq filter as the real one.
		writeFileSync(
			join(bin, 'gh'),
			`#!/bin/sh\nsha=\${2#*/commits/}; sha=\${sha%%/*}\ncase "$2" in\n*/pulls) f=pulls-$sha ;;\n*/check-runs*) f=checks-$sha ;;\n*) exit 1 ;;\nesac\n[ -f "${bin}/$f.json" ] && exec jq -r "$4" "${bin}/$f.json"\n`,
		);
		chmodSync(join(bin, 'gh'), 0o755);
		const out = execFileSync('bash', [SCRIPT], {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env, PATH: bin + delimiter + process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_REPOSITORY: 'me/it', GITHUB_SHA: sha },
		});
		const said = out.trim().split('\n').map((line) => line.split('='));
		assert.deepEqual(said.map(([job]) => job), ALL);
		return said.filter(([, runs]) => runs === 'true').map(([job]) => job);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test('a PR runs what its own changes reach', () => {
	for (const [file, jobs] of [
		['docs/guide/control.md', ['check']],
		['README.md', ['check']],
		['docs/images/cover.webp', ['check']],
		['apps/docs/astro.config.mjs', ['check']],
		['scripts/news.mjs', ['check']],
		['.github/workflows/release.yml', ['check']],
		['docs/developers/oauth.md', ['check', 'e2e']],
		['apps/worker/src/app.ts', ['check', 'worker', 'e2e']],
		['apps/worker/test/oauth.test.mjs', ['check', 'worker']],
		['apps/web/src/App.tsx', ['check', 'web', 'e2e']],
		['apps/web/src/App.test.ts', ['check']],
		['apps/web/browser/hold.test.mjs', ['check', 'web']],
		['apps/web/browser/server.mjs', ['check', 'worker', 'web']],
		['apps/web/src/api/offline.ts', ['check', 'web', 'e2e', 'android']],
		['packages/drivers/src/index.ts', ['check', 'worker', 'e2e']],
		['packages/core/src/index.ts', ['check', 'worker', 'web', 'e2e']],
		['packages/core/src/index.test.ts', ['check']],
		['packages/core/test/cases/hub.json', ALL],
		['e2e/browser/cable.test.mjs', ['check', 'e2e']],
		['apps/android/app/src/main/a.kt', ['check', 'android']],
		['pnpm-lock.yaml', ['check', 'worker', 'web', 'e2e']],
		['.github/workflows/ci.yml', ALL],
		['.github/actions/setup/action.yml', ALL],
		['scripts/ci-plan.sh', ALL],
	])
		assert.deepEqual(plan([file]), jobs, file);
	assert.deepEqual(plan(['docs/README.md', 'apps/android/a.kt']), ['check', 'android']);
});

test('what main did meanwhile is not of the PR', () => {
	assert.deepEqual(plan(['docs/README.md'], { behind: true }), ['check']);
});

test('a squashed PR that passed with the same files is not tested again', () => {
	for (const file of ['apps/worker/src/a.ts', 'apps/android/a.kt', 'docs/README.md']) assert.deepEqual(plan([file], { event: 'push' }), [], file);
});

test('a push runs what it changes when the PR did not pass, or what is on main is something else', () => {
	for (const why of [{ ci: 'failure' }, { ci: null }, { behind: true }, { edited: true }, { known: false }]) {
		assert.deepEqual(plan(['apps/worker/src/a.ts'], { event: 'push', ...why }), ['check', 'worker', 'e2e'], JSON.stringify(why));
		assert.deepEqual(plan(['docs/README.md'], { event: 'push', ...why }), ['check'], JSON.stringify(why));
	}
});

test('what failed on main is tested until it passes, whatever comes after it', () => {
	const red = ['apps/worker/src/broken.ts'];
	assert.deepEqual(plan(['docs/README.md'], { event: 'push', red }), ['check', 'worker', 'e2e']);
	assert.deepEqual(plan(['apps/android/a.kt'], { event: 'push', red, ci: 'failure' }), ['check', 'worker', 'e2e', 'android']);
	assert.deepEqual(plan(['docs/README.md'], { event: 'push', green: false }), ALL);
	// It is not of the PR.
	assert.deepEqual(plan(['docs/README.md'], { red }), ['check']);
});

test('a change to the checks or to the dependencies runs again on main', () => {
	for (const [file, jobs] of [
		['.github/workflows/ci.yml', ALL],
		['scripts/ci-plan.sh', ALL],
		['pnpm-lock.yaml', ['check', 'worker', 'web', 'e2e']],
		['apps/android/app/build.gradle.kts', ['check', 'android']],
		['apps/android/gradle/libs.versions.toml', ['check', 'android']],
	])
		assert.deepEqual(plan([file], { event: 'push' }), jobs, file);
});

test('a job runs when a file changes that its tests read in another folder', () => {
	const files = new Set(execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((file) => file && existsSync(join(ROOT, file))));
	const read = (file) => readFileSync(join(ROOT, file), 'utf8');
	/** The files of the repository that one names, by their path from it or by the name of their package. */
	const named = (file) => {
		const from = file.startsWith('apps/android/') ? 'apps/android/app' : dirname(file);
		const paths = [...read(file).matchAll(/['"`](\.\.?\/[^'"`?\s]+)/g)].map(([, path]) => posix.join(from, path));
		const packages = [...read(file).matchAll(/from ['"]@concurrent\/([a-z]+)['"]/g)].map(([, name]) => `packages/${name}/src/index.ts`);
		return [...paths, ...packages].flatMap((path) => ['', '.ts', '.tsx', '.mjs'].map((end) => path + end)).filter((path) => files.has(path));
	};
	const starts = {
		// What `check` runs of the Worker, because it reads every page.
		worker: (file) => file.startsWith('apps/worker/') && file !== 'apps/worker/test/docs.test.mjs',
		web: (file) => file.startsWith('apps/web/browser/') || file === 'apps/web/vite.config.ts' || (file.startsWith('apps/web/src/') && !file.includes('.test.')),
		e2e: (file) => file.startsWith('e2e/browser/') || file === 'scripts/build.mjs' || (/^apps\/(web|worker)\/(src\/|[^/]+$)/.test(file) && !file.includes('.test.')),
		android: (file) => file.startsWith('apps/android/app/src/test/'),
	};
	for (const [job, isStart] of Object.entries(starts)) {
		const reached = new Set([...files].filter((file) => /\.(ts|tsx|mts|mjs|kt)$/.test(file) && isStart(file)));
		assert.ok(reached.size > 0, job);
		for (const file of reached) if (/\.(ts|tsx|mts|mjs|kt)$/.test(file)) for (const next of named(file)) reached.add(next);
		const own = { worker: 'apps/worker/', web: 'apps/web/', e2e: 'e2e/', android: 'apps/android/' }[job];
		const outside = [...reached].filter((file) => !file.startsWith(own));
		assert.ok(outside.length > 0, job);
		// One commit for each would take minutes, so the script says which paths it looks at.
		const specs = specsOf(job);
		const seen = new Set(execFileSync('git', ['ls-files', '--', ...specs], { cwd: ROOT, encoding: 'utf8' }).split('\n'));
		assert.deepEqual(outside.filter((file) => !seen.has(file)), [], `${job} does not look at what its tests read`);
	}
});

/** The paths that the script gives to `job`, as Bash reads them. */
function specsOf(job) {
	const text = readFileSync(SCRIPT, 'utf8');
	const lists = [...text.matchAll(/^(?:ci|node)=\(.*\)$/gm)].map(([line]) => line).join('\n');
	const [call] = new RegExp(`^job ${job} (?:.*\\\\\\n)*.*$`, 'm').exec(text);
	return execFileSync('bash', ['-c', `${lists}\njob() { shift; printf '%s\\n' "$@"; }\n${call}`], { encoding: 'utf8' }).trim().split('\n');
}
