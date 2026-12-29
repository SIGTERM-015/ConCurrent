import type { APIRoute, GetStaticPaths } from 'astro';
import { formerly, pages, toMarkdown } from '../lib/markdown';

export const getStaticPaths = (async () =>
	(await pages()).flatMap((page) => [page.id, ...formerly(page.id)].map((id) => ({ params: { page: id }, props: { text: toMarkdown(page) } })))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => new Response(props.text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
