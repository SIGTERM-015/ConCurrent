// Plans what the `release` workflow publishes: which version, from which commit, with which release notes.
// The workflow runs `node scripts/release.mjs plan`; the rest is plain functions that scripts/test/release.test.mjs
// calls with literal tags. The channels, versions and branches are described in docs/developers/releases.md.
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

/**
 * What makes the Android app another one, for the notice that there is a newer one. The app also carries the web app, for its
 * offline panel and for the set-up of a hub. Of that only the rules of the panel and that set-up count, or people would have to
 * install another one every night.
 */
export const APP_PATHS = ['apps/android', 'apps/web/src/api/offline.ts', 'apps/web/src/api/hub-device.ts', 'apps/web/src/screens/HubInApp.tsx', 'apps/web/src/screens/Networks.tsx', 'apps/web/src/cable/phone.ts', 'apps/web/src/cable/pieces.ts', 'apps/web/src/cable/wifi.ts', ':(exclude,glob)apps/android/app/src/test/**', ':(exclude,glob)apps/android/app/src/androidTest/**'];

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
/** The number of the run that published a nightly, which is the last part of its version. */
const runOf = (nightly) => Number(parseVersion(nightly).pre[2]);
const last = (list) => list[list.length - 1] ?? null;

/** The names of the Durable Objects that a cloudflare.config.ts exports. */
export const objectsIn = (config) => [...config.matchAll(/(\w+): exports\.durableObject\(/g)].map(([, name]) => name);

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

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * What people read on GitHub: how much changed, the news, and the whole list folded under them, or open without any.
 * scripts/news.mjs has the news, with the pull requests that they tell, in `told`. `changelog` is the list that GitHub
 * makes of the pull requests, with who made each. Without it, it is the one of the commits.
 */
export function notesFor({ version, tag, prevTag, changes, appFrom }, { news = [], told = [] } = {}, changelog = '') {
	const authors = [...changelog.matchAll(/^\* .+ by @(\S+) in https:\S+$/gm)].map(([, author]) => author);
	const count = authors.length > 0 ? `${many(authors.length, 'change')} from ${many(new Set(authors).size, 'contributor')}` : many(changes.length, 'change');
	const list = changelog.trim() || changes.map((change) => `- ${change}`).join('\n');
	const rest = changes.filter((change) => /^(feat|fix|perf)\b/.test(change) && !told.some((number) => change.endsWith(`(#${number})`))).length;
	const apk = `https://github.com/SIGTERM-015/ConCurrent/releases/download/${appFrom ?? tag}/concurrent-${appFrom?.slice(TAG_PREFIX.length) ?? version}.apk`;
	return [
		`**${tag}** · ${prevTag ? count : 'First release'}`,
		...(news.length > 0 ? [news.map(({ en }) => `- **${en.title}.** ${en.text}`).join('\n')] : []),
		...(news.length > 0 && rest > 0 ? [`### Plus ${rest} more ${rest === 1 ? 'fix or improvement' : 'fixes and improvements'}.`] : []),
		...(list === '' ? [] : news.length > 0 ? ['<details>\n<summary>Full changelog</summary>', list, '</details>'] : [list]),
		`[Android app](${apk}) · [Run your own](https://docs.concurrent.sigterm.vodka/${isNightly(version) ? 'nightly/' : ''}guide/deploy/)`,
	].join('\n\n');
}

/**
 * The Android app of a release: its revision, and the release of the same channel that already has it. `from` is
 * null when the app is new, and only then is it built.
 */
function appOf({ sha, channel, io }) {
	const revision = io.countOf(sha, APP_PATHS);
	const earlier = versionsOf(io.tags()).filter(channel === 'stable' ? isStable : isNightly);
	const same = earlier.find((version) => {
		const commit = io.commitOf(TAG_PREFIX + version);
		return io.countOf(commit, APP_PATHS) === revision && !io.changed(commit, sha, APP_PATHS);
	});
	return { revision, from: same ? TAG_PREFIX + same : null };
}

/** A release as the `deploy` job needs it. Its channel is in its version, so it cannot go to the server of the other one. */
function deployOf(version, sha) {
	return { channel: isNightly(version) ? 'nightly' : 'stable', version, tag: `${TAG_PREFIX}${version}`, sha, asset: `concurrent-${version}.tar.gz` };
}
/** One that is out already. */
const published = (version, io) => deployOf(version, io.commitOf(TAG_PREFIX + version));

function release({ version, sha, channel, prevTag, io }) {
	const prevSha = prevTag ? io.commitOf(prevTag) : null;
	const app = appOf({ sha, channel, io });
	const newest = channel === 'nightly' || versionsOf(io.tags()).filter(isStable).every((other) => compareVersions(other, version) < 0);
	return {
		...deployOf(version, sha),
		title: channel === 'nightly' ? `ConCurrent Nightly ${version} (${sha.slice(0, 12)})` : `ConCurrent ${version}`,
		prevTag,
		/** The commits since then, by their subject. */
		changes: prevSha ? io.log(prevSha, sha, PATHS) : [],
		/** The release that has the Android app of this one, when it did not change. */
		appFrom: app.from,
		/** Null when the app did not change, so there is nothing to build. */
		apkAsset: app.from ? null : `concurrent-${version}.apk`,
		appRevision: app.revision,
		releaseFlag: channel === 'nightly' ? '--prerelease' : newest ? '--latest' : '--latest=false',
		/** A fix for an older line is for whoever runs that line. Ours stays on the newest. */
		deploy: newest,
	};
}

/** The last of these runs of the workflow that took the nightly server back, by the name that the workflow gives to them. */
export function backIn(runs) {
	const backs = runs.flatMap(({ title, run }) => {
		const version = /^release nightly back to v?(\S+)$/.exec(title)?.[1];
		return version ? [{ version, run }] : [];
	});
	return backs.reduce((newest, one) => (newest && newest.run > one.run ? newest : one), null);
}

/**
 * The run that took the nightly server back, or null when a nightly came out after it. What made somebody go back is still
 * in `main`, and only a person knows when it no longer is. It holds whichever release is the latest: whoever goes back may
 * also delete the bad one, and then the one on the server is.
 */
function wentBack(nightlies, io) {
	const back = nightlies.length > 0 ? backIn(io.runs()) : null;
	return back && back.run > runOf(last(nightlies)) ? back : null;
}

/** Puts a release that is out already on the server of its channel. */
function backTo({ target, channel, version, run, io }) {
	if (version) throw new Error('Going back publishes nothing. Leave version empty.');
	const wanted = target.startsWith(TAG_PREFIX) ? target.slice(TAG_PREFIX.length) : target;
	const versions = versionsOf(io.tags()).filter(channel === 'stable' ? isStable : isNightly);
	if (!versions.includes(wanted)) throw new Error(`${target} is no ${channel} release.`);
	const latest = last(versions);
	// This run again, days later. It would not count as the last word on what the server has.
	if (channel === 'nightly' && runOf(latest) > Number(run)) throw new Error(`${TAG_PREFIX}${latest} came out after this run. Start a new one.`);
	const has = io.objectsOf(TAG_PREFIX + wanted);
	const lacks = io.objectsOf(TAG_PREFIX + latest).filter((name) => !has.includes(name));
	if (lacks.length > 0) throw new Error(`${TAG_PREFIX}${wanted} is from before ${lacks.join(' and ')}, and Cloudflare takes no Worker without a Durable Object that the server has. Choose a later one.`);
	return { releases: [], deploys: [published(wanted, io)], skipped: [`${TAG_PREFIX}${wanted} goes to the ${channel} server again.`] };
}

function nightly({ byItself, sha, now, run, io }) {
	const versions = versionsOf(io.tags());
	const nightlies = versions.filter(isNightly);
	const own = nightlies.find((version) => runOf(version) === Number(run));
	const back = wentBack(nightlies, io);
	// The whole run again, after it published. What may be left is to deploy it, unless the server has another one by now.
	if (own) return { releases: [], ...(own === last(nightlies) && !back && { deploys: [published(own, io)] }), skipped: [`This run published ${TAG_PREFIX}${own} already.`] };
	if (byItself && back) {
		return { releases: [], skipped: [`Run ${back.run} took the server back to ${TAG_PREFIX}${back.version}, so no nightly comes out by itself. When main is good again, publish one by hand.`] };
	}
	const status = io.ciStatus(sha);
	if (status !== 'success') {
		return { releases: [], skipped: [`ci-ok is ${status} on ${sha.slice(0, 7)}, so no nightly tonight.`] };
	}
	const stables = versions.filter(isStable);
	const prev = last(nightlies) ?? last(stables);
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
	const back = wentBack(versions.filter(isNightly), io);
	if (back && back.version !== nightlyVersion) throw new Error(`Run ${back.run} took the nightly server back from ${TAG_PREFIX}${nightlyVersion}. Publish a good nightly first.`);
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
	// The whole run again would publish the same as the patch after it.
	if (io.commitOf(TAG_PREFIX + line) === sha) throw new Error(`${TAG_PREFIX}${line} already ships this commit.`);
	const status = io.ciStatus(sha);
	if (status !== 'success') throw new Error(`ci-ok is ${status} on ${sha.slice(0, 7)}. Wait for it to pass.`);
	const target = `${major}.${minor}.${parseVersion(line).patch + 1}`;
	return release({ version: target, sha, channel: 'stable', prevTag: `${TAG_PREFIX}${line}`, io });
}

/**
 * Everything the workflow publishes for one run. A scheduled run and a `nightly` dispatch publish a nightly from
 * `main`. A `stable` dispatch from `main` promotes the latest nightly, commit unchanged; from a `release-X.Y` branch
 * it publishes that branch's head as the next patch of X.Y. With `target`, a tag, it publishes nothing and takes the
 * server of that channel back to it. `deploys` is there when what goes to a server is not what it publishes.
 */
export function plan({ event, refName, sha, channel, version, target = '', actor, now, run, io }) {
	if (event === 'schedule' || channel === 'nightly') {
		if (refName !== 'main') throw new Error(`Nightlies come from main, not ${refName}.`);
		if (target) return backTo({ target, channel, version, run, io });
		if (version) throw new Error('A nightly takes its version from the last stable release. Leave version empty.');
		return nightly({ byItself: event === 'schedule', sha, now, run, io });
	}
	if (channel !== 'stable') throw new Error(`channel is ${channel}, want nightly or stable.`);
	const role = io.roleOf(actor);
	if (!MAINTAINER_ROLES.includes(role)) {
		throw new Error(`A stable release takes the admin or maintain role on the repository, and ${actor} has ${role}.`);
	}
	if (target) {
		if (refName !== 'main') throw new Error(`Go back from main, not from ${refName}.`);
		return backTo({ target, channel, version, run, io });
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
	/** How many commits up to `sha` touched these paths. */
	countOf: (sha, paths, cwd) => Number(git(['rev-list', '--count', sha, '--', ...paths], cwd)),
	log: (from, to, paths, cwd) =>
		git(['log', '--format=%s', `${from}..${to}`, '--', ...paths], cwd)
			.split('\n')
			.filter(Boolean),
	objectsOf: (tag, cwd) => objectsIn(git(['show', `${tag}:apps/worker/cloudflare.config.ts`], cwd)),
	/** The last runs of the workflow that somebody started and that ended well. */
	runs: () =>
		JSON.parse(
			gh(
				'api',
				`repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/release.yml/runs?event=workflow_dispatch&branch=main&status=success&per_page=100`,
				'--jq',
				'[.workflow_runs[] | {title: .display_title, run: .run_number}]',
			),
		),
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
		const { releases, deploys = releases.filter((r) => r.deploy), skipped } = plan({
			event: env.EVENT,
			refName: env.GITHUB_REF_NAME,
			sha: env.GITHUB_SHA,
			channel: env.CHANNEL || 'nightly',
			version: env.VERSION || '',
			target: env.BACK_TO || '',
			actor: env.ACTOR,
			now: new Date(),
			run: env.RUN,
			io: gitIo,
		});
		for (const line of skipped) console.log(`::notice::${line}`);
		for (const r of [...releases, ...deploys.filter((one) => !releases.includes(one))]) console.log(`${r.tag} from ${r.sha}\n  ${r.asset}`);
		if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `releases=${JSON.stringify(releases)}\ndeploys=${JSON.stringify(deploys)}\n`);
	} catch (error) {
		console.error(`::error::${error.message}`);
		process.exit(1);
	}
}
