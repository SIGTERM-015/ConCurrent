import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { APP_PATHS, backIn, compareVersions, gitIo, nextBase, notesFor, objectsIn, PATHS, plan, versionsOf } from '../release.mjs';

const NOW = new Date('2026-12-13T03:17:00Z');

function io({ tags = [], ci = 'success', role = 'admin', changed = true, commits = {}, revisions = {}, runs = [], objects = {} } = {}) {
	return {
		tags: () => tags,
		commitOf: (tag) => commits[tag] ?? `sha-of-${tag}`,
		changed: (_from, _to, paths) => (paths === APP_PATHS ? false : changed),
		log: () => ['feat(worker): add the thing', 'fix(worker): mend it'],
		roleOf: () => role,
		countOf: (sha) => revisions[sha] ?? 12,
		ciStatus: () => ci,
		runs: () => runs,
		objectsOf: (tag) => objects[tag] ?? ['DeviceSession', 'HubSession'],
	};
}

const base = { event: 'schedule', refName: 'main', sha: 'abcdef1234', channel: 'nightly', version: '', actor: 'me', now: NOW, run: 7 };

test('semver precedence puts a release after its pre-releases and compares numbers as numbers', () => {
	assert.ok(compareVersions('0.3.0-nightly.20261126.9', '0.3.0-nightly.20261126.10') < 0);
	assert.ok(compareVersions('0.3.0-nightly.20261126.57', '0.3.0') < 0);
	assert.ok(compareVersions('0.3.0', '0.2.0') > 0);
});

test('the first nightly previews 0.1.0 and has no previous tag', () => {
	const { releases } = plan({ ...base, io: io() });
	assert.equal(releases.length, 1);
	assert.equal(releases[0].tag, 'v0.1.0-nightly.20261213.7');
	assert.equal(releases[0].releaseFlag, '--prerelease');
	assert.equal(releases[0].title, 'ConCurrent Nightly 0.1.0-nightly.20261213.7 (abcdef1234)');
	assert.equal(notesFor(releases[0]).split('\n')[0], '**v0.1.0-nightly.20261213.7** · First release');
});

test('a nightly previews one minor above the last stable and lists the commits since the last nightly', () => {
	const tags = ['v0.2.0', 'v0.3.0-nightly.20261201.3'];
	assert.equal(nextBase(versionsOf(tags).filter((v) => !v.includes('-'))), '0.3.0');
	const { releases } = plan({ ...base, io: io({ tags }) });
	assert.equal(releases[0].version, '0.3.0-nightly.20261213.7');
	assert.match(notesFor(releases[0]), / · 2 changes\n\n- feat\(worker\): add the thing\n- fix\(worker\): mend it/);
});

test('no nightly when ci-ok has not passed or nothing in the Worker changed', () => {
	assert.deepEqual(plan({ ...base, io: io({ ci: 'failure' }) }).releases, []);
	const { releases, skipped } = plan({ ...base, io: io({ tags: ['v0.1.0-nightly.20261201.3'], changed: false }) });
	assert.deepEqual(releases, []);
	assert.match(skipped[0], /Nothing in the Worker changed since v0\.1\.0-nightly\.20261201\.3/);
});

test('stable promotes the commit of the latest nightly, unchanged', () => {
	const tags = ['v0.1.0-nightly.20261201.3', 'v0.1.0-nightly.20261205.5'];
	const { releases } = plan({
		...base,
		event: 'workflow_dispatch',
		channel: 'stable',
		io: io({ tags, commits: { 'v0.1.0-nightly.20261205.5': 'promoted-sha' } }),
	});
	assert.equal(releases[0].tag, 'v0.1.0');
	assert.equal(releases[0].sha, 'promoted-sha');
	assert.equal(releases[0].releaseFlag, '--latest');
	assert.equal(releases[0].deploy, true);
});

test('stable takes the admin or maintain role and refuses an already shipped nightly', () => {
	const dispatch = { ...base, event: 'workflow_dispatch', channel: 'stable' };
	assert.throws(() => plan({ ...dispatch, io: io({ role: 'write', tags: ['v0.1.0-nightly.20261201.3'] }) }), /admin or maintain role.*write/);
	assert.throws(() => plan({ ...dispatch, io: io({ tags: ['v0.1.0-nightly.20261201.3', 'v0.1.0'] }) }), /already ships/);
	assert.throws(() => plan({ ...dispatch, io: io() }), /no nightly yet/);
});

test('a fix on release-X.Y publishes the next patch of that line', () => {
	const { releases } = plan({
		...base,
		event: 'workflow_dispatch',
		channel: 'stable',
		refName: 'release-0.3',
		io: io({ tags: ['v0.3.0', 'v0.3.1', 'v0.4.0'] }),
	});
	assert.equal(releases[0].version, '0.3.2');
	// 0.4.0 is out, so this one neither becomes the latest nor replaces it where we run it.
	assert.equal(releases[0].releaseFlag, '--latest=false');
	assert.equal(releases[0].deploy, false);
	assert.throws(
		() => plan({ ...base, event: 'workflow_dispatch', channel: 'stable', refName: 'feature-x', io: io({ tags: ['v0.3.0'] }) }),
		/not from feature-x/,
	);
});

test('the Android app is built only when it is not in an earlier release of the same channel', () => {
	const tags = ['v0.1.0-nightly.20261201.3', 'v0.1.0-nightly.20261205.5'];
	const revisions = { 'sha-of-v0.1.0-nightly.20261201.3': 11 };
	const same = plan({ ...base, io: io({ tags, revisions }) }).releases[0];
	assert.equal(same.apkAsset, null);
	assert.equal(same.appRevision, 12);
	assert.match(notesFor(same), /\/v0\.1\.0-nightly\.20261205\.5\/concurrent-0\.1\.0-nightly\.20261205\.5\.apk\)/);
	const newer = plan({ ...base, io: io({ tags, revisions: { ...revisions, abcdef1234: 13 } }) }).releases[0];
	assert.equal(newer.apkAsset, 'concurrent-0.1.0-nightly.20261213.7.apk');
	assert.match(notesFor(newer), /\/v0\.1\.0-nightly\.20261213\.7\/concurrent-0\.1\.0-nightly\.20261213\.7\.apk\)/);
	// Whoever has a stable app is only told of stable ones, so the first stable release brings its own.
	const stable = plan({ ...base, event: 'workflow_dispatch', channel: 'stable', io: io({ tags }) }).releases[0];
	assert.equal(stable.apkAsset, 'concurrent-0.1.0.apk');
});

test('the whole run again, after it published, only deploys', () => {
	const tags = ['v0.1.0-nightly.20261201.3', 'v0.1.0-nightly.20261212.7'];
	const again = plan({ ...base, io: io({ tags, commits: { 'v0.1.0-nightly.20261212.7': 'published-sha' } }) });
	assert.deepEqual(again.releases, []);
	assert.deepEqual(again.deploys, [{ channel: 'nightly', version: '0.1.0-nightly.20261212.7', tag: 'v0.1.0-nightly.20261212.7', sha: 'published-sha', asset: 'concurrent-0.1.0-nightly.20261212.7.tar.gz' }]);
	// A newer one is on the server by now.
	const late = plan({ ...base, io: io({ tags: [...tags, 'v0.1.0-nightly.20261213.8'] }) });
	assert.deepEqual([late.releases, late.deploys], [[], undefined]);
	const fix = { ...base, event: 'workflow_dispatch', channel: 'stable', refName: 'release-0.3' };
	assert.throws(() => plan({ ...fix, io: io({ tags: ['v0.3.0', 'v0.3.1'], commits: { 'v0.3.1': base.sha } }) }), /v0\.3\.1 already ships this commit/);
});

const OUT = ['v0.1.0-nightly.20261201.3', 'v0.1.0-nightly.20261205.5', 'v0.1.0', 'v0.2.0', 'v0.3.0-nightly.20261212.6'];

test('going back publishes nothing and deploys the release that is out, to the server of its channel', () => {
	const back = { ...base, event: 'workflow_dispatch' };
	const nightly = plan({ ...back, target: 'v0.1.0-nightly.20261205.5', io: io({ tags: OUT, ci: 'failure', commits: { 'v0.1.0-nightly.20261205.5': 'old-sha' } }) });
	assert.deepEqual(nightly.releases, []);
	assert.deepEqual(nightly.deploys, [{ channel: 'nightly', version: '0.1.0-nightly.20261205.5', tag: 'v0.1.0-nightly.20261205.5', sha: 'old-sha', asset: 'concurrent-0.1.0-nightly.20261205.5.tar.gz' }]);
	const stable = plan({ ...back, channel: 'stable', target: 'v0.1.0', io: io({ tags: OUT }) });
	assert.deepEqual(stable.deploys.map(({ channel, tag }) => [channel, tag]), [['stable', 'v0.1.0']]);
});

test('going back takes only a release of that channel that the server can have', () => {
	const back = { ...base, event: 'workflow_dispatch', io: io({ tags: OUT }) };
	assert.throws(() => plan({ ...back, target: 'v0.1.0' }), /v0\.1\.0 is no nightly release/);
	assert.throws(() => plan({ ...back, channel: 'stable', target: 'v0.1.0-nightly.20261205.5' }), /is no stable release/);
	for (const target of ['v0.9.0', 'main', '$(id)', 'v', '0.v1.0', ' v0.1.0']) assert.throws(() => plan({ ...back, channel: 'stable', target }), /is no stable release/, target);
	assert.throws(() => plan({ ...back, channel: 'stable', target: 'v0.1.0', io: io({ tags: OUT, role: 'write' }) }), /admin or maintain role/);
	assert.throws(() => plan({ ...back, channel: 'stable', target: 'v0.1.0', refName: 'release-0.1' }), /Go back from main/);
	assert.throws(() => plan({ ...back, target: 'v0.1.0-nightly.20261205.5', version: '1.0.0' }), /Leave version empty/);
	assert.throws(() => plan({ ...back, target: 'v0.1.0-nightly.20261205.5', run: 4 }), /v0\.3\.0-nightly\.20261212\.6 came out after this run/);
	assert.throws(
		() => plan({ ...back, target: 'v0.1.0-nightly.20261205.5', io: io({ tags: OUT, objects: { 'v0.1.0-nightly.20261205.5': ['DeviceSession'] } }) }),
		/v0\.1\.0-nightly\.20261205\.5 is from before HubSession/,
	);
});

test('after going back no nightly comes out by itself, nor is the bad one promoted, until somebody publishes one', () => {
	const runs = [{ title: 'release nightly back to v0.1.0-nightly.20261205.5', run: 7 }, { title: 'release nightly', run: 6 }];
	const evening = { ...base, run: 8 };
	const byHand = { ...evening, event: 'workflow_dispatch' };
	const held = plan({ ...evening, io: io({ tags: OUT, runs }) });
	assert.deepEqual([held.releases, held.deploys], [[], undefined]);
	assert.match(held.skipped[0], /Run 7 took the server back to v0\.1\.0-nightly\.20261205\.5/);
	assert.throws(() => plan({ ...byHand, channel: 'stable', io: io({ tags: OUT, runs }) }), /back from v0\.3\.0-nightly\.20261212\.6/);
	// The run of the bad one, again.
	assert.equal(plan({ ...byHand, run: 6, io: io({ tags: OUT, runs }) }).deploys, undefined);
	// Whoever went back also deleted the bad one, so the one on the server is the latest.
	const without = OUT.filter((tag) => !tag.endsWith('.6'));
	assert.deepEqual(plan({ ...evening, io: io({ tags: without, runs }) }).releases, []);

	assert.equal(plan({ ...byHand, io: io({ tags: OUT, runs }) }).releases[0].version, '0.3.0-nightly.20261213.8');
	const later = plan({ ...evening, run: 9, io: io({ tags: [...OUT, 'v0.3.0-nightly.20261213.8'], runs }) });
	assert.equal(later.releases[0].version, '0.3.0-nightly.20261213.9');
	// Somebody put the latest one there again, so it can be promoted.
	const forward = [{ title: 'release nightly back to v0.3.0-nightly.20261212.6', run: 8 }, ...runs];
	assert.equal(plan({ ...byHand, channel: 'stable', io: io({ tags: OUT, runs: forward }) }).releases[0].version, '0.3.0');
});

test('a run that went back is known by its name', () => {
	assert.equal(backIn([]), null);
	assert.equal(backIn([{ title: 'release nightly', run: 9 }, { title: 'release stable back to v0.1.0', run: 8 }, { title: 'release', run: 1 }]), null);
	assert.deepEqual(backIn([{ title: 'release nightly back to 0.2.0-nightly.1.2', run: 4 }, { title: 'release nightly back to v0.2.0-nightly.1.1', run: 5 }]), { version: '0.2.0-nightly.1.1', run: 5 });
	assert.match(readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'), /^run-name: release \$\{\{ inputs\.channel \|\| 'nightly' \}\}\$\{\{ inputs\.back_to && format\(' back to \{0\}', inputs\.back_to\) \}\}$/m);
});

test('the Durable Objects of the Worker are found in its configuration', () => {
	const found = objectsIn(readFileSync(new URL('../../apps/worker/cloudflare.config.ts', import.meta.url), 'utf8'));
	for (const name of ['DeviceSession', 'HubSession']) assert.ok(found.includes(name), name);
});

test('nightlies come only from main', () => {
	assert.throws(() => plan({ ...base, refName: 'release-0.3', io: io() }), /Nightlies come from main/);
});

function withGitRepo(fn) {
	const dir = mkdtempSync(join(tmpdir(), 'concurrent-release-test-'));
	const git = (...args) =>
		execFileSync('git', args, {
			cwd: dir,
			encoding: 'utf8',
			env: {
				...process.env,
				GIT_AUTHOR_NAME: 'Test',
				GIT_AUTHOR_EMAIL: 'test@example.com',
				GIT_COMMITTER_NAME: 'Test',
				GIT_COMMITTER_EMAIL: 'test@example.com',
			},
		}).trim();
	const commitFile = (relPath, content, message) => {
		const full = join(dir, relPath);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, content);
		git('add', relPath);
		git('commit', '-m', message);
		return git('rev-parse', 'HEAD');
	};
	try {
		git('init', '-b', 'main');
		const baseSha = commitFile('package.json', '{"name":"concurrent"}\n', 'chore: init');
		return fn({ dir, git, commitFile, baseSha });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('PATHS watches everything that ships and ignores tests and docs', () => {
	const shipped = [
		'apps/web/src/App.tsx',
		'apps/worker/src/app.ts',
		'apps/android/app/src/main/java/app/concurrent/android/LauncherActivity.kt',
		'apps/android/app/build.gradle.kts',
		'packages/core/src/contracts.ts',
		'packages/drivers/src/pishock.ts',
		'packages/integrations/src/mcp.ts',
		'pnpm-lock.yaml',
		'pnpm-workspace.yaml',
	];
	for (const file of shipped) {
		withGitRepo(({ dir, commitFile, baseSha }) => {
			const nextSha = commitFile(file, 'export const x = 1;\n', `feat: touch ${file}`);
			assert.equal(gitIo.changed(baseSha, nextSha, PATHS, dir), true, `expected ${file} to trigger a release`);
			assert.deepEqual(gitIo.log(baseSha, nextSha, PATHS, dir), [`feat: touch ${file}`]);
		});
	}

	const ignored = [
		'apps/web/src/App.test.ts',
		'apps/web/src/App.test.tsx',
		'apps/worker/src/index.test.ts',
		'apps/worker/test/worker.test.mjs',
		'apps/web/browser/harness.mjs',
		'apps/android/app/src/test/java/app/concurrent/android/DeviceApiClientTest.kt',
		'apps/android/app/src/androidTest/java/app/concurrent/android/WidgetInstrumentedTest.kt',
		'apps/android/README.md',
		'packages/core/src/contracts.test.ts',
		'packages/drivers/test/pishock.test.ts',
		'packages/integrations/test/mcp.test.ts',
		'docs/README.md',
		'docs/guide/deploy.md',
		'docs/developers/api.md',
		'README.md',
		'e2e/providers.mjs',
		'.github/workflows/ci.yml',
	];
	for (const file of ignored) {
		withGitRepo(({ dir, commitFile, baseSha }) => {
			const nextSha = commitFile(file, '// test or doc\n', `docs: touch ${file}`);
			assert.equal(gitIo.changed(baseSha, nextSha, PATHS, dir), false, `expected ${file} to be ignored`);
			assert.deepEqual(gitIo.log(baseSha, nextSha, PATHS, dir), []);
		});
	}
});

test('APP_PATHS counts what makes another Android app: its code, the rules of the offline panel and the set-up of a hub', () => {
	// A path that moved away would count nothing, and say nothing.
	for (const path of APP_PATHS.filter((one) => !one.startsWith(':'))) assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
	withGitRepo(({ dir, commitFile }) => {
		const count = (file) => gitIo.countOf(commitFile(file, 'x\n', `feat: touch ${file}`), APP_PATHS, dir);
		assert.equal(count('apps/android/app/src/main/a.kt'), 1);
		assert.equal(count('apps/web/src/api/offline.ts'), 2);
		assert.equal(count('apps/web/src/api/hub-device.ts'), 3);
		assert.equal(count('apps/web/src/screens/Networks.tsx'), 4);
		assert.equal(count('apps/web/src/App.tsx'), 4);
		assert.equal(count('apps/web/src/api/offline.test.ts'), 4);
		assert.equal(count('apps/android/app/src/test/java/a.kt'), 4);
	});
});
