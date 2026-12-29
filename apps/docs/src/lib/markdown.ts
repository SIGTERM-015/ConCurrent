import { getCollection, type CollectionEntry } from 'astro:content';
import { BASE, MOVED, SITE } from '../../site.mjs';
import { index } from './index';

// Every page as Markdown for programs that read.
type Page = CollectionEntry<'docs'>;

/** The address of a page as Markdown. The first one has no name in its own address. */
export const markdownUrl = (id: string) => `${SITE}${BASE}/${id || 'index'}.md`;

/** Links between pages lead to the Markdown of the other page. */
function link(target: string, id: string): string {
	const url = new URL(target, `${SITE}${BASE}/${id}/`);
	const page = url.origin === SITE && url.pathname.startsWith(`${BASE}/`) && /^(?:(.+)\/)?$/.exec(url.pathname.slice(BASE.length + 1));
	return page ? markdownUrl(page[1] ?? '') + url.hash : url.href;
}

export function toMarkdown({ id, body = '', data }: Page): string {
	const text = body.replace(/^!\[.*\]\(.*\)\n+/gm, '').replace(/\]\(([^)\s]+)\)/g, (_, target: string) => `](${link(target, id)})`);
	return `# ${data.title}\n\n> ${data.description}\n\n${text.trim()}\n`;
}

/** In the order of docs/README.md, which goes first. */
export async function pages(): Promise<Page[]> {
	const all = new Map((await getCollection('docs')).map((page) => [page.id, page]));
	return ['index', ...index.pages.keys()].map((id) => all.get(id)!);
}
/** Where a page was before says the same. */
export const formerly = (id: string) => Object.entries(MOVED).flatMap(([from, to]) => (to === id ? [from] : []));
