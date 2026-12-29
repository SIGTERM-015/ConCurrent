// Where the docs are published, which of the two versions this build is, and which pages there are. The configuration, the
// pages and the scripts read it, so another address edits one file (and packages/core/src/docs.ts, for the app's links).
//
// Stable is at the root and nightly under /nightly. DOCS_CHANNEL picks one, and DOCS_STABLE is the version of the
// latest stable release, empty until there is one. .github/workflows/deploy-docs.yml sets both.
export const SITE = 'https://docs.concurrent.sigterm.vodka';
export const REPO = 'https://github.com/SIGTERM-015/ConCurrent';

export const STABLE = process.env.DOCS_STABLE || null;
export const CHANNEL = process.env.DOCS_CHANNEL || 'nightly';
if (CHANNEL !== 'nightly' && CHANNEL !== 'stable') throw new Error(`DOCS_CHANNEL is ${CHANNEL}, want nightly or stable.`);
if (CHANNEL === 'stable' && !STABLE) throw new Error('The stable docs need DOCS_STABLE, the version they describe.');

export const BASES = { stable: '', nightly: '/nightly' };
export const BASE = BASES[CHANNEL];
/** Where links to files of the repository point. */
export const REF = CHANNEL === 'stable' ? `v${STABLE}` : 'main';
export const SERVERS = { stable: 'https://concurrent.sigterm.vodka', nightly: 'https://nightly.concurrent.sigterm.vodka' };
/** The server of this version. */
export const SERVER = SERVERS[CHANNEL];

/**
 * The address of a file of /docs. docs/guide/control.md is guide/control, and docs/README.md is the first page. The others at the
 * top are there because GitHub looks for them, and are for developers: docs/CODE_OF_CONDUCT.md is developers/code-of-conduct.
 */
export function idOf(file) {
	if (file === 'README.md') return 'index';
	const name = file.replace(/\.md$/, '');
	return name.includes('/') ? name : `developers/${name.toLowerCase().replaceAll('_', '-')}`;
}

/**
 * docs/README.md is the first page and the list of all the others: a `##` for each half of the docs, a `###` for each group and
 * a line for each page, `- [Title](folder/page.md): what it is about`. The sidebar, the pages and llms.txt come from there.
 */
export function indexOf(readme) {
	const sections = readme.split(/^## /m).slice(1).map((half) => {
		const groups = half.split(/^### /m).slice(1).map((group) => ({
			label: group.split('\n')[0],
			pages: [...group.matchAll(/^- \[(.+)\]\((.+\.md)\): (.+)$/gm)].map(([, title, file, description]) => ({ id: idOf(file), title, description })),
		}));
		return { label: half.split('\n')[0], folder: groups[0].pages[0].id.split('/')[0], groups };
	});
	const [, title, tagline] = /^# (.+)\n+(.+)$/m.exec(readme);
	return { home: { title, tagline }, sections, pages: new Map(sections.flatMap(({ groups }) => groups.flatMap(({ pages }) => pages)).map((page) => [page.id, page])) };
}

/** Where pages were until December 2026. Servers and links from before still name them. */
export const MOVED = {
	introduction: 'index',
	'using/devices': 'guide/devices',
	'using/control': 'guide/control',
	'using/sharing': 'guide/sharing',
	'using/wearing': 'guide/wearing',
	'mini-games': 'guide/mini-games',
	'android-widgets': 'guide/android',
	deploy: 'guide/deploy',
	concepts: 'guide/sharing',
	agents: 'developers/agents',
	api: 'developers/api',
	integrations: 'developers/api',
	mcp: 'developers/mcp',
	oauth: 'developers/oauth',
	webhooks: 'developers/webhooks',
	'quick-start': 'developers/contributing',
	contributing: 'developers/contributing',
	architecture: 'developers/architecture',
	releases: 'developers/releases',
	roadmap: 'index',
};
