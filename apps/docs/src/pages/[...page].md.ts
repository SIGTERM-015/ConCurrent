import type { APIRoute, GetStaticPaths } from 'astro';
import { sections, toMarkdown } from '../lib/markdown';

export const getStaticPaths = (async () =>
	(await sections()).flatMap(({ pages }) => pages.map((page) => ({ params: { page: page.id }, props: { text: toMarkdown(page) } })))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => new Response(props.text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
