import type { APIRoute } from 'astro';
import { BASE, BASES, CHANNEL, REPO, SERVER, SITE, STABLE } from '../../site.mjs';
import { index } from '../lib/index';
import { markdownUrl } from '../lib/markdown';

// The index that agents look for: https://llmstxt.org
const which =
	CHANNEL === 'stable'
		? `This describes the stable version, ${STABLE}. The nightly is described in ${SITE}${BASES.nightly}/llms.txt.`
		: `This describes the nightly, built from \`main\`. ${STABLE ? `The stable version, ${STABLE}, is described in ${SITE}${BASES.stable}/llms.txt.` : 'There is no stable release yet.'}`;

export const GET: APIRoute = () => {
	const groups = index.sections.flatMap(({ label, groups }) =>
		groups.map((group) => `## ${label}: ${group.label}\n\n${group.pages.map((page) => `- [${page.title}](${markdownUrl(page.id)}): ${page.description}`).join('\n')}`),
	);
	const text = `# ConCurrent

> A shared remote for PiShock and OpenShock devices, on one Cloudflare Worker. It has a web app, an Android app, a REST API, an MCP server and signed webhooks, and every command passes the same grant check.

${which}

- To use a device for someone, read [For agents](${markdownUrl('developers/agents')}) first.
- MCP server: \`${SERVER}/mcp\`
- OpenAPI document: ${SERVER}/openapi.json
- Every page in one file: ${SITE}${BASE}/llms-full.txt
- To work on the code, read ${REPO}/blob/main/AGENTS.md

${groups.join('\n\n')}
`;
	return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
