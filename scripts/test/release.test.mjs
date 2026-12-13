import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, nextBase, plan, versionsOf } from '../release.mjs';

const NOW = new Date('2026-12-13T03:17:00Z');

function io({ tags = [], ci = 'success', role = 'admin', changed = true, commits = {} } = {}) {
	return {
		tags: () => tags,
		commitOf: (tag) => commits[tag] ?? `sha-of-${tag}`,
		changed: () => changed,
		log: () => ['feat(worker): add the thing', 'fix(worker): mend it'],
		roleOf: () => role,
		ciStatus: () => ci,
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
	assert.equal(releases[0].notes.split('\n')[0], 'First release.');
});

test('a nightly previews one minor above the last stable and lists the commits since the last nightly', () => {
	const tags = ['v0.2.0', 'v0.3.0-nightly.20261201.3'];
	assert.equal(nextBase(versionsOf(tags).filter((v) => !v.includes('-'))), '0.3.0');
	const { releases } = plan({ ...base, io: io({ tags }) });
	assert.equal(releases[0].version, '0.3.0-nightly.20261213.7');
	assert.match(releases[0].notes, /Changes since v0\.3\.0-nightly\.20261201\.3:\n\n- feat\(worker\): add the thing\n- fix\(worker\): mend it/);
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
	assert.throws(
		() => plan({ ...base, event: 'workflow_dispatch', channel: 'stable', refName: 'feature-x', io: io({ tags: ['v0.3.0'] }) }),
		/not from feature-x/,
	);
});

test('nightlies come only from main', () => {
	assert.throws(() => plan({ ...base, refName: 'release-0.3', io: io() }), /Nightlies come from main/);
});
