import { defineRouteMiddleware } from '@astrojs/starlight/route-data';
import { CHANNEL, STABLE } from '../site.mjs';
import { index } from './lib/index';
import { markdownUrl } from './lib/markdown';

export const onRequest = defineRouteMiddleware((context) => {
	const route = context.locals.starlightRoute;
	// A Pages error document can be served at any missing URL.
	if (route.entry.id === '404') {
		route.head = route.head.filter(({ attrs }) => attrs?.rel !== 'canonical' && attrs?.property !== 'og:url');
		return;
	}
	// Each half of the docs has its own sidebar, and its last page does not go on into the other.
	const half = index.sections.find(({ folder }) => route.id.startsWith(`${folder}/`));
	const group = route.sidebar.find((entry) => entry.type === 'group' && entry.label === half?.label);
	if (half && group?.type === 'group') {
		route.sidebar = group.entries;
		for (const to of ['prev', 'next'] as const) if (!route.pagination[to]?.href.includes(`/${half.folder}/`)) route.pagination[to] = undefined;
	}
	route.head.push({ tag: 'link', attrs: { rel: 'alternate', type: 'text/markdown', href: markdownUrl(route.entry.id) } });
	// Whoever searches wants the version most people have.
	if (CHANNEL === 'nightly' && STABLE) route.head.push({ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } });
});
