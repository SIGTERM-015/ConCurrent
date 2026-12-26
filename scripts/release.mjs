// Plans what the `release` workflow publishes: which version, from which commit, with which release notes.
// The workflow runs `node scripts/release.mjs plan`; the rest is plain functions that scripts/test/release.test.mjs
// calls with literal tags. The channels, versions and branches are described in docs/releases.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TAG_PREFIX = 'v';
// Everything that ships in the built Worker, web assets, and Android app, so a change to docs, tests, or CI does not make a nightly.
export const PATHS = [
	'apps/worker',
	'apps/web',
	'apps/android',
	'packages',
	'package.json',
	'pnpm-lock.yaml',
	'pnpm-workspace.yaml',
	':(exclude,glob)**/*.test.ts',
	':(exclude,glob)**/*.test.tsx',
	':(exclude,glob)**/*.test.mjs',
	':(exclude,glob)apps/worker/test/**',
	':(exclude,glob)apps/web/browser/**',
	':(exclude,glob)apps/android/app/src/test/**',
	':(exclude,glob)apps/android/app/src/androidTest/**',
	':(exclude,glob)packages/*/test/**',
	':(exclude,glob)**/*.md',
];

const MAINTAINER_ROLES = ['admin', 'maintain'];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const RELEASE_BRANCH = /^release-(\d+)\.(\d+)$/;

export function parseVersion(text) {
	const match = SEMVER.exec(text);
	if (!match) return null;
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		pre: match[4] ? match[4].split('.') : [],
	};
}

/** SemVer precedence: numbers compare as numbers, and a release sorts after its pre-releases. */
export function compareVersions(a, b) {
	const x = parseVersion(a);
	const y = parseVersion(b);
	for (const part of ['major', 'minor', 'patch']) if (x[part] !== y[part]) return x[part] - y[part];
	if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		const [p, q] = [x.pre[i], y.pre[i]];
		if (p === undefined) return -1;
		if (q === undefined) return 1;
		const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
		if (pn && qn && Number(p) !== Number(q)) return Number(p) - Number(q);
		if (pn !== qn) return pn ? -1 : 1;
		if (!pn && p !== q) return p < q ? -1 : 1;
	}
	return 0;
}

const isNightly = (version) => parseVersion(version).pre[0] === 'nightly';
const isStable = (version) => parseVersion(version).pre.length === 0;
const last = (list) => list[list.length - 1] ?? null;

/** Released versions, oldest first. */
export function versionsOf(tags) {
	return tags
		.filter((tag) => tag.startsWith(TAG_PREFIX))
		.map((tag) => tag.slice(TAG_PREFIX.length))
		.filter((version) => parseVersion(version))
		.sort(compareVersions);
}

/** The version the next nightlies preview: one minor above the last stable release. */
export function nextBase(stables) {
	const latest = last(stables);
	if (!latest) return '0.1.0';
	const { major, minor } = parseVersion(latest);
	return `${major}.${minor + 1}.0`;
}

function baseOf(version) {
	const { major, minor, patch } = parseVersion(version);
	return `${major}.${minor}.${patch}`;
}

function notesFor(version, prevTag, subjects) {
	const changes = prevTag
		? [`Changes since ${prevTag}:`, '', ...(subjects.length > 0 ? subjects.map((s) => `- ${s}`) : ['- None.'])]
		: ['First release.'];
	return [
		...changes,
		'',
		`Deploy: download \`concurrent-${version}.tar.gz\`, verify it against \`SHA256SUMS\`, and follow \`docs/deploy.md\` (prebuilt unpack + \`cf deploy --prebuilt --secrets-file ...\`).`,
	].join('\n');
}

function release({ version, sha, channel, prevTag, io }) {
	const tag = `${TAG_PREFIX}${version}`;
	const prevSha = prevTag ? io.commitOf(prevTag) : null;
	return {
		channel,
		version,
		tag,
		sha,
		title: `ConCurrent ${version}`,
		notes: notesFor(version, prevTag, prevSha ? io.log(prevSha, sha, PATHS) : []),
		asset: `concurrent-${version}.tar.gz`,
		apkAsset: `concurrent-${version}.apk`,
		releaseFlag: channel === 'nightly' ? '--prerelease' : '--latest',
	};
}

function nightly({ sha, now, run, io }) {
	const status = io.ciStatus(sha);
	if (status !== 'success') {
		return { releases: [], skipped: [`ci-ok is ${status} on ${sha.slice(0, 7)}, so no nightly tonight.`] };
	}
	const versions = versionsOf(io.tags());
	const stables = versions.filter(isStable);
	const prev = last(versions.filter(isNightly)) ?? last(stables);
	const prevTag = prev ? `${TAG_PREFIX}${prev}` : null;
	if (prevTag && !io.changed(io.commitOf(prevTag), sha, PATHS)) {
		return { releases: [], skipped: [`Nothing in the Worker changed since ${prevTag}.`] };
	}
	const date = now.toISOString().slice(0, 10).replaceAll('-', '');
	const version = `${nextBase(stables)}-nightly.${date}.${run}`;
	return { releases: [release({ version, sha, channel: 'nightly', prevTag, io })], skipped: [] };
}

// A nightly previews a version above every stable release before it. So a nightly that sorts below the latest
// stable release has shipped already, and a target at or above the version it previews is above every stable one.
function promotion({ version, io }) {
	const versions = versionsOf(io.tags());
	const nightlyVersion = last(versions.filter(isNightly));
	if (!nightlyVersion) throw new Error('There is no nightly yet, so there is nothing to promote.');
	const latest = last(versions.filter(isStable));
	if (latest && compareVersions(nightlyVersion, latest) < 0) {
		throw new Error(`${TAG_PREFIX}${latest} already ships ${TAG_PREFIX}${nightlyVersion}. Wait for the next nightly.`);
	}
	const target = version || baseOf(nightlyVersion);
	if (!parseVersion(target) || !isStable(target)) throw new Error(`version is ${target}, want X.Y.Z such as 1.0.0`);
	if (compareVersions(target, baseOf(nightlyVersion)) < 0) {
		throw new Error(`${target} is lower than ${baseOf(nightlyVersion)}, the version ${TAG_PREFIX}${nightlyVersion} previews.`);
	}
	return release({
		version: target,
		sha: io.commitOf(`${TAG_PREFIX}${nightlyVersion}`),
		channel: 'stable',
		prevTag: latest ? `${TAG_PREFIX}${latest}` : null,
		io,
	});
}

function fix({ refName, version, sha, io }) {
	const [, major, minor] = RELEASE_BRANCH.exec(refName);
	if (version) throw new Error(`A fix takes the next patch version of ${major}.${minor}. Leave version empty.`);
	const stables = versionsOf(io.tags()).filter(isStable);
	const line = last(stables.filter((v) => v.startsWith(`${major}.${minor}.`)));
	if (!line) throw new Error(`There is no ${TAG_PREFIX}${major}.${minor}.0 to fix.`);
	const status = io.ciStatus(sha);
	if (status !== 'success') throw new Error(`ci-ok is ${status} on ${sha.slice(0, 7)}. Wait for it to pass.`);
	const target = `${major}.${minor}.${parseVersion(line).patch + 1}`;
	return release({ version: target, sha, channel: 'stable', prevTag: `${TAG_PREFIX}${line}`, io });
}

/**
 * Everything the workflow publishes for one run. A scheduled run and a `nightly` dispatch publish a nightly from
 * `main`. A `stable` dispatch from `main` promotes the latest nightly, commit unchanged; from a `release-X.Y` branch
 * it publishes that branch's head as the next patch of X.Y.
 */
export function plan({ event, refName, sha, channel, version, actor, now, run, io }) {
	if (event === 'schedule' || channel === 'nightly') {
		if (refName !== 'main') throw new Error(`Nightlies come from main, not ${refName}.`);
		if (version) throw new Error('A nightly takes its version from the last stable release. Leave version empty.');
		return nightly({ sha, now, run, io });
	}
	if (channel !== 'stable') throw new Error(`channel is ${channel}, want nightly or stable.`);
	const role = io.roleOf(actor);
	if (!MAINTAINER_ROLES.includes(role)) {
		throw new Error(`A stable release takes the admin or maintain role on the repository, and ${actor} has ${role}.`);
	}
	if (refName === 'main') return { releases: [promotion({ version, io })], skipped: [] };
	if (RELEASE_BRANCH.test(refName)) return { releases: [fix({ refName, version, sha, io })], skipped: [] };
	throw new Error(
		`Run a stable release from main (it promotes the latest nightly) or from a release-X.Y branch (a fix), not from ${refName}.`,
	);
}

function git(args, cwd) {
	return execFileSync('git', args, { encoding: 'utf8', cwd }).trim();
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();

export const gitIo = {
	tags: (cwd) => git(['tag', '--list'], cwd).split('\n').filter(Boolean),
	commitOf: (tag, cwd) => git(['rev-list', '-n', '1', tag], cwd),
	changed: (from, to, paths, cwd) => {
		const result = spawnSync('git', ['diff', '--quiet', from, to, '--', ...paths], { cwd, encoding: 'utf8' });
		if (result.status > 1 || result.status === null) throw new Error(`git diff failed: ${result.stderr}`);
		return result.status === 1;
	},
	log: (from, to, paths, cwd) =>
		git(['log', '--format=%s', `${from}..${to}`, '--', ...paths], cwd)
			.split('\n')
			.filter(Boolean),
	roleOf: (actor) =>
		gh(
			'api',
			`repos/${process.env.GITHUB_REPOSITORY}/collaborators/${actor}/permission`,
			'--jq',
			'.role_name // "" | if . == "" then "none" else . end',
		),
	ciStatus: (sha) =>
		gh(
			'api',
			`repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/check-runs?check_name=ci-ok`,
			'--jq',
			'.check_runs | if length == 0 then "missing" else (sort_by(.started_at) | last | .conclusion // "pending") end',
		),
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const env = process.env;
	try {
		if (process.argv[2] !== 'plan') throw new Error('usage: release.mjs plan');
		const { releases, skipped } = plan({
			event: env.EVENT,
			refName: env.GITHUB_REF_NAME,
			sha: env.GITHUB_SHA,
			channel: env.CHANNEL || 'nightly',
			version: env.VERSION || '',
			actor: env.ACTOR,
			now: new Date(),
			run: env.RUN,
			io: gitIo,
		});
		for (const line of skipped) console.log(`::notice::${line}`);
		for (const r of releases) console.log(`${r.tag} from ${r.sha}\n  ${r.asset}`);
		if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}\n`);
	} catch (error) {
		console.error(`::error::${error.message}`);
		process.exit(1);
	}
}
