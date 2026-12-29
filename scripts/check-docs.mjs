// Keeps the docs next to the code. AGENTS.md says which document goes with what.
//   node scripts/check-docs.mjs                 every file, heading and button that a Markdown file names is there, and no
//                                               Markdown is out of its place
//   node scripts/check-docs.mjs --pr <files>    a PR that changes what somebody uses also changes the docs, or says why not.
//                                               <files> lists what it changes, and PR_TITLE and PR_BODY are of the PR
// What is wrong is printed, and it exits 1. apps/worker/test/docs.test.mjs does the same for the routes of the API.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** In code, what begins with one of these is a path from the root of the repository. */
const FROM_ROOT = /^(?:apps|docs|e2e|packages|scripts|\.github|\.githooks)\//;
const SOURCE = /\.(?:tsx?|mts|mjs|kt|sh|yml)$/;
/** Named in the docs, and of somebody else's program. */
const ELSEWHERE = new Set(['lights.mjs']);

/** The files of the repository, new ones included. */
export const filesOf = (cwd = root) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean);
/** What a build writes is not in the repository, and may be named all the same. */
const isBuilt = (path) => spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: root }).status === 0;

/** The anchor that GitHub and the site give to a heading. */
const slug = (heading) => heading.replace(/`|\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anchorsOf = (markdown) => new Set([...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((match) => slug(match[1])));

/** What `markdown`, the file `source`, names and is not in `files`. `read` gives the text of another file. */
export function lostIn(markdown, source, files, read, built = isBuilt) {
	const all = new Set(files);
	const there = (path) => all.has(path) || files.some((file) => file.startsWith(path + '/'));
	const lost = [];
	let fenced = false;
	for (const [index, line] of markdown.split('\n').entries()) {
		const say = (what) => lost.push(`${source}:${index + 1} ${what}`);
		if (/^\s*```/.test(line)) {
			fenced = !fenced;
			continue;
		}
		const code = fenced ? [line] : [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
		for (const word of code.flatMap((text) => text.split(/[\s"'=,;:()]+/))) {
			if (!/^[\w@./-]+$/.test(word) || ELSEWHERE.has(word)) continue;
			const path = word.replace(/\/$/, '');
			if (FROM_ROOT.test(word) ? there(path) || built(path) : !SOURCE.test(word) || files.some((file) => file === path || file.endsWith('/' + path))) continue;
			say(`names ${word}, which is not there`);
		}
		if (fenced) continue;
		for (const [, target] of line.replace(/`[^`]*`/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
			if (/^[a-z]+:/.test(target)) continue;
			const [path, anchor] = target.split('#');
			const file = path ? posix.normalize(posix.join(posix.dirname(source), path)) : source;
			if (!there(file)) say(`links to ${target}, which is not there`);
			else if (anchor && file.endsWith('.md') && !anchorsOf(file === source ? markdown : read(file)).has(anchor)) say(`links to ${target}, which has no such heading`);
		}
	}
	return lost;
}

/** In bold in the guide, and not a text of the app: names, and what is of the phone or of the sign-in. */
const NO_TEXT = new Set(['Stable', 'ConCurrent Nightly', 'email', 'Shortcuts', 'Get Contents of URL', 'Show More', 'Add to Home Screen']);
/** What the guide calls by a name that the app does not have. `texts` is the code of the app. A sentence in bold is a heading. */
export function unsaidIn(markdown, source, texts) {
	const bold = [...markdown.replace(/^```[\s\S]*?^```/gm, '').matchAll(/\*\*([^*\n]+)\*\*/g)].map((match) => match[1].replace(/:$/, ''));
	const said = (label) => new RegExp(`['"\`>]${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}…?['"\`<]`).test(texts);
	// With a part that changes, such as `Answer X%`, there is nothing to look for.
	return [...new Set(bold)].filter((label) => !/\.$|\\<|\bX\b/.test(label) && !NO_TEXT.has(label) && !said(label)).map((label) => `${source} says "${label}", which is no text of the app`);
}
export const textsOf = (files, read) =>
	files
		.filter((file) => /^apps\/(?:web\/src|android\/app\/src\/main)\/.+\.(?:tsx?|kt|xml)$/.test(file) && !/\.test\./.test(file))
		.map(read)
		.join('\n')
		.replace(/\\'/g, "'")
		.replace(/&amp;/g, '&');

/** Each file of these is a page of the site, and docs/README.md lists them. The three at the root are what GitHub and the agents open first, and the two at the top of docs what GitHub shows to whoever contributes. */
const PLACE = /^(?:(?:README|AGENTS|CLAUDE)\.md|docs\/(?:README|CONTRIBUTING|CODE_OF_CONDUCT|(?:guide|developers)\/[a-z-]+)\.md)$/;
export function misplacedIn(files, index) {
	const pages = files.filter((file) => /\.mdx?$/i.test(file));
	const listed = new Set([...index.matchAll(/^- \[.+\]\((.+)\): .+$/gm)].map((match) => 'docs/' + match[1]));
	return [
		...pages.filter((file) => !PLACE.test(file)).map((file) => `${file} is Markdown out of its place. Write it in the page of docs/guide or docs/developers where it belongs`),
		...pages.filter((file) => file.startsWith('docs/') && file !== 'docs/README.md' && PLACE.test(file) && !listed.has(file)).map((file) => `docs/README.md does not list ${file}`),
	];
}

const DOCS = /^(?:(?:README|AGENTS)\.md|docs\/.+)$/;
/** Why a PR cannot go in as it is, or null. Tests, refactors and the like change nothing for whoever reads the docs. */
export function lacksDocs({ title, body, files }) {
	if (!/^(?:feat|fix)[(!:]|^\w+(?:\([^)]*\))?!:/.test(title) || files.some((file) => DOCS.test(file))) return null;
	if (/^Docs: (?:\S+ +){2,}\S/im.test(body.replace(/\r/g, ''))) return null;
	return 'It changes what the app does and none of its docs. Bring them up to date (AGENTS.md says which), or write a line in the description that begins with "Docs: " and says why they stay true.';
}

export function checkAll() {
	const read = (file) => readFileSync(root + file, 'utf8');
	const files = filesOf();
	const pages = files.filter((file) => file.endsWith('.md'));
	const texts = textsOf(files, read);
	return [
		...misplacedIn(files, read('docs/README.md')),
		...pages.flatMap((file) => lostIn(read(file), file, files, read)),
		// What the deploy guide names in bold is mostly of Clerk and Cloudflare.
		...pages.filter((file) => file.startsWith('docs/guide/') && file !== 'docs/guide/deploy.md').flatMap((file) => unsaidIn(read(file), file, texts)),
	];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [flag, list] = process.argv.slice(2);
	let wrong;
	if (flag === '--pr') {
		const { PR_TITLE: title = '', PR_BODY: body = '' } = process.env;
		wrong = [lacksDocs({ title, body, files: readFileSync(list, 'utf8').split('\n').filter(Boolean) })].filter(Boolean);
	} else {
		wrong = checkAll();
	}
	for (const one of wrong) console.error(`docs: ${one}`);
	process.exit(wrong.length > 0 ? 1 : 0);
}
