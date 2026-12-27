import { getCollection, type CollectionEntry } from 'astro:content';
import { BASE, SIDEBAR, SITE } from '../../site.mjs';
import grantFields from '../generated/grant-fields.md?raw';
import { FEATURES } from './features';

// Every page as Markdown for programs that read, without the parts that only a browser draws.
type Page = CollectionEntry<'docs'>;

/** The address of a page as Markdown. */
export const markdownUrl = (id: string) => `${SITE}${BASE}/${id}.md`;

/** What each component of an MDX page says in words. */
const COMPONENTS: Record<string, string> = {
	Channels:
		'Nightly comes from `main` every day at 20:00 in Madrid and runs on https://nightly.concurrent.sigterm.vodka. Stable is a nightly that a maintainer promoted, and runs on https://concurrent.sigterm.vodka. See [Releases and channels](../releases/).',
	FeatureList: FEATURES.map((f) => `- **${f.name}** (${f.status}): ${f.summary}`).join('\n'),
	GrantFields: grantFields.trim(),
};

/** Links between pages lead to the Markdown of the other page. */
function link(target: string, id: string): string {
	const url = new URL(target, `${SITE}${BASE}/${id}/`);
	const page = url.origin === SITE && url.pathname.startsWith(`${BASE}/`) && /^(.+)\/$/.exec(url.pathname.slice(BASE.length + 1))?.[1];
	return page ? markdownUrl(page) + url.hash : url.href;
}

export function toMarkdown({ id, body = '', data }: Page): string {
	const text = body
		.replace(/^import .+\n/gm, '')
		.replace(/<!--[^]*?-->\n*/g, '')
		.replace(/^!\[.*\]\(.*\)\n+/gm, '')
		.replace(/^<([A-Z]\w*) \/>$/gm, (_, name: string) => {
			const words = COMPONENTS[name];
			if (!words) throw new Error(`${id}: src/lib/markdown.ts does not say <${name} /> in words`);
			return words;
		})
		.replace(/\]\(([^)\s]+)\)/g, (_, target: string) => `](${link(target, id)})`);
	return `# ${data.title}\n\n> ${data.description}\n\n${text.trim()}\n`;
}

/** The pages in the order of the sidebar. A page that is not there would be lost, so it fails the build. */
export async function sections() {
	const pages = new Map((await getCollection('docs')).filter((p) => p.id !== '404').map((p) => [p.id, p]));
	const listed = SIDEBAR.map(({ label, items }) => ({
		label,
		pages: items.map((id) => {
			const page = pages.get(id);
			if (!page) throw new Error(`The sidebar has ${id}, which does not exist`);
			pages.delete(id);
			return page;
		}),
	}));
	if (pages.size > 0) throw new Error(`Not in the sidebar: ${[...pages.keys()].join(', ')}`);
	return listed;
}
