import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';
import { getCollection } from 'astro:content';
import { CHANNEL, STABLE } from '../site.mjs';
import { markdownUrl } from './lib/markdown';
import { STATUS } from './lib/status';

type Entry = StarlightRouteData['sidebar'][number];

// The sidebar shows the same status badge as the page title, read from each page's `status` frontmatter.
const statusBySlug = new Map(
	(await getCollection('docs')).flatMap((page) => (page.data.status ? [[page.id, page.data.status]] : [])),
);

function badge(entries: Entry[]): void {
	for (const entry of entries) {
		if (entry.type === 'group') {
			badge(entry.entries);
			continue;
		}
		const slug = entry.href.replace(import.meta.env.BASE_URL, '').replace(/^\/|\/$/g, '');
		const status = statusBySlug.get(slug);
		if (status) entry.badge = { text: STATUS[status].label, variant: 'default', class: `cc-status cc-status--${status}` };
	}
}

export const onRequest = defineRouteMiddleware((context) => {
	const route = context.locals.starlightRoute;
	badge(route.sidebar);
	// A Pages error document can be served at any missing URL.
	if (route.entry.id === '404') {
		route.head = route.head.filter(({ attrs }) => attrs?.rel !== 'canonical' && attrs?.property !== 'og:url');
		return;
	}
	route.head.push({ tag: 'link', attrs: { rel: 'alternate', type: 'text/markdown', href: markdownUrl(route.entry.id) } });
	// Whoever searches wants the version most people have.
	if (CHANNEL === 'nightly' && STABLE) route.head.push({ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } });
});
