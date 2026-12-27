// Where the docs are published, and which of the two versions this build is. The configuration, the pages and the
// scripts read it, so another address edits one file (and packages/core/src/docs.ts, for the app's links).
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
/** The server of this version. */
export const SERVER = CHANNEL === 'stable' ? 'https://concurrent.sigterm.vodka' : 'https://nightly.concurrent.sigterm.vodka';

/** The order of the pages, for the sidebar and for llms.txt. */
export const SIDEBAR = [
	{ label: 'Start here', items: ['introduction', 'quick-start', 'deploy'] },
	{ label: 'Using the app', items: ['using/devices', 'using/control', 'using/sharing', 'using/wearing', 'android-widgets'] },
	{ label: 'Understand', items: ['concepts', 'architecture', 'api', 'releases'] },
	{ label: 'Features', items: ['integrations', 'agents', 'mcp', 'oauth', 'webhooks', 'mini-games'] },
	{ label: 'Project', items: ['contributing', 'roadmap'] },
];
