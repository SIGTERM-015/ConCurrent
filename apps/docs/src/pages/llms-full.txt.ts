import type { APIRoute } from 'astro';
import { sections, toMarkdown } from '../lib/markdown';

export const GET: APIRoute = async () =>
	new Response((await sections()).flatMap(({ pages }) => pages.map(toMarkdown)).join('\n---\n\n'), {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
