// Copies the Markdown in /docs into the site, so /docs stays the one source of truth. Every build and typecheck
// runs it. It turns the first `# heading` into the page title, rewrites links between the synced files into site
// links and links to other repository files into GitHub links, and writes the grant table that the concepts page
// imports. It also copies the icon and the sky of the app. A missing heading or table fails the build rather than
// publishing a half page.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, CHANNEL, REF, REPO } from '../site.mjs';

const app = fileURLToPath(new URL('..', import.meta.url));
const repo = fileURLToPath(new URL('../../..', import.meta.url));

export const SOURCES = [
	{
		source: 'docs/deploy.md',
		page: 'deploy',
		title: 'Deploy',
		description: 'Deploy ConCurrent on Cloudflare Workers with D1, secrets and Clerk, and keep it updated.',
	},
	{
		source: 'docs/architecture.md',
		page: 'architecture',
		description: 'The design of ConCurrent: identity, grants, device sessions, pulses and safety.',
	},
	{
		source: 'docs/api.md',
		page: 'api',
		title: 'Worker API',
		description: 'REST endpoints, provider connections, WebSocket live control, MCP and webhooks.',
	},
	{
		source: 'docs/releases.md',
		page: 'releases',
		title: 'Releases and channels',
		description: 'How nightly and stable releases are made, verified, deployed and fixed.',
	},
];

const pageOf = new Map(SOURCES.map((s) => [s.source, s.page]));
const PAGES = /^apps\/docs\/src\/content\/docs\/(.+)\.mdx?$/;

export function rewriteLinks(markdown, source) {
	return markdown.replace(/\]\(([^)\s]+)\)/g, (match, target) => {
		if (/^[a-z]+:|^#/.test(target)) return match;
		const [path, hash = ''] = target.split('#');
		const file = posix.normalize(posix.join(posix.dirname(source), path));
		const anchor = hash ? `#${hash}` : '';
		const page = pageOf.get(file) ?? PAGES.exec(file)?.[1];
		if (page) return `](${BASE}/${page}/${anchor})`;
		return `](${REPO}/blob/${REF}/${file}${anchor})`;
	});
}

export function toPage(markdown, { source, title, description, status }) {
	const heading = /^# (.+)\n+/.exec(markdown);
	if (!heading) throw new Error(`${source} must start with a "# " heading`);
	const frontmatter = [
		'---',
		`title: ${JSON.stringify(title ?? heading[1])}`,
		`description: ${JSON.stringify(description)}`,
		status && `status: ${status}`,
		`editUrl: ${REPO}/edit/main/${source}`,
		'---',
		`<!-- Written by apps/docs/scripts/sync-docs.mjs from ${source}. Edit that file. -->`,
	].filter(Boolean);
	return `${frontmatter.join('\n')}\n\n${rewriteLinks(markdown.slice(heading[0].length), source)}`;
}

export function grantTable(markdown) {
	const table = /^\| Field \| Meaning \|\n(?:\|.*\|\n?)+/m.exec(markdown);
	if (!table) throw new Error('docs/architecture.md lost its "| Field | Meaning |" grant table');
	return table[0];
}

function write(relative, content) {
	const file = `${app}${relative}`;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	for (const entry of SOURCES) {
		const markdown = readFileSync(`${repo}${entry.source}`, 'utf8');
		write(`src/content/docs/${entry.page}.md`, toPage(markdown, entry));
	}
	write('src/generated/grant-fields.md', grantTable(readFileSync(`${repo}docs/architecture.md`, 'utf8')));
	const picture = (from, to) => {
		mkdirSync(dirname(`${app}${to}`), { recursive: true });
		copyFileSync(`${repo}apps/web/public/${from}`, `${app}${to}`);
	};
	picture(CHANNEL === 'nightly' ? 'nightly/icon.svg' : 'icon.svg', 'public/favicon.svg');
	for (const name of ['sky-light', 'sky-dark', 'clouds-light', 'clouds-dark']) picture(`nightly/${name}.webp`, `src/generated/${name}.webp`);
}
