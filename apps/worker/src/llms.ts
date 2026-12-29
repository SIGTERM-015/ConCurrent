import { docsOf } from '@concurrent/core';
import { channelOf } from './version';

/** What an agent that was only given the address of this server needs to start: https://llmstxt.org */
export function llms(origin: string, version: string) {
  const docs = docsOf(channelOf(version));
  return `# ConCurrent

> A shared remote for PiShock and OpenShock devices. This is a server, version ${version}.

- MCP server: \`${origin}/mcp\`. It asks the person for access by itself.
- REST API: \`${origin}/api/v1\`, with \`Authorization: Bearer <key>\`. The person makes a key in Access, Integrations.
- [OpenAPI document](${origin}/openapi.json): every operation with its schemas

## Docs for this version

- [For agents](${docs}developers/agents.md): how to connect, send a command and read a refusal
- [All pages](${docs}llms.txt)
- [All pages in one file](${docs}llms-full.txt)
`;
}
