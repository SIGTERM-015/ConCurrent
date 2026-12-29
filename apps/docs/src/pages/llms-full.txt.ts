import type { APIRoute } from 'astro';
import { pages, toMarkdown } from '../lib/markdown';

export const GET: APIRoute = async () =>
	new Response((await pages()).map(toMarkdown).join('\n---\n\n'), {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
