import { z } from 'zod';

// Model Context Protocol over Streamable HTTP, without an SDK. The current revision (2026-07-28) carries the
// protocol version in every request's `_meta` and mirrors it into headers. Earlier revisions open with an
// `initialize` handshake. This server speaks both and keeps no session: every request stands alone.
export const MODERN_VERSIONS = ['2026-07-28'] as const;
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
const SUPPORTED: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

export const ErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  HeaderMismatch: -32020,
  UnsupportedProtocolVersion: -32022,
} as const;

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };
export type Tool<A = unknown> = {
  name: string;
  title: string;
  description: string;
  input: z.ZodType<A>;
  readOnly: boolean;
  destructive: boolean;
};
export type ServerInfo = { name: string; version: string; instructions: string };
export type McpRequest = {
  header(name: string): string | undefined;
  body: unknown;
};
export type McpReply = { status: number; body?: unknown };

const Id = z.union([z.string(), z.int()]);
const Message = z.object({
  jsonrpc: z.literal('2.0'),
  id: Id.optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
});
const CallParams = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() });

function failure(id: z.infer<typeof Id> | null, code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}
// `Mcp-Name` may carry a value Base64 encoded between `=?base64?` and `?=`.
function headerValue(raw: string | undefined) {
  const encoded = raw?.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/)?.[1];
  if (encoded === undefined) return raw;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function toolList(tools: Tool[]) {
  return tools.map((tool) => {
    const { $schema: _, ...inputSchema } = z.toJSONSchema(tool.input, { io: 'input' }) as Record<string, unknown>;
    return {
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema,
      annotations: {
        readOnlyHint: tool.readOnly,
        destructiveHint: tool.destructive,
        idempotentHint: tool.readOnly,
        openWorldHint: !tool.readOnly,
      },
    };
  });
}

/**
 * Answers one HTTP POST to the MCP endpoint. `call` runs a tool whose arguments already passed its schema.
 * Tool failures come back as results with `isError`, so the model can read why and adjust.
 */
export async function handleMcp(
  request: McpRequest,
  server: ServerInfo,
  tools: Tool[],
  call: (name: string, args: unknown) => Promise<ToolResult>,
): Promise<McpReply> {
  const parsed = Message.safeParse(request.body);
  if (!parsed.success) {
    const id = Id.safeParse((request.body as { id?: unknown } | null)?.id);
    return { status: 400, body: failure(id.success ? id.data : null, ErrorCode.InvalidRequest, 'Invalid JSON-RPC request') };
  }
  const { id, method, params = {} } = parsed.data;
  const meta = params._meta as Record<string, unknown> | undefined;
  const bodyVersion = meta?.[VERSION_KEY];
  const headerVersion = request.header('MCP-Protocol-Version');
  const modern = bodyVersion !== undefined;
  const version = modern ? bodyVersion : (headerVersion ?? '2025-03-26');

  if (typeof version !== 'string' || !SUPPORTED.includes(version) || (modern && !MODERN_VERSIONS.includes(version as never)))
    if (method !== 'initialize')
      return {
        status: 400,
        body: failure(id ?? null, ErrorCode.UnsupportedProtocolVersion, 'Unsupported protocol version', {
          supported: SUPPORTED,
          requested: version,
        }),
      };
  if (modern) {
    const mismatch =
      headerVersion !== bodyVersion
        ? 'MCP-Protocol-Version'
        : request.header('Mcp-Method') !== method
          ? 'Mcp-Method'
          : method === 'tools/call' && headerValue(request.header('Mcp-Name')) !== params.name
            ? 'Mcp-Name'
            : null;
    if (mismatch)
      return {
        status: 400,
        body: failure(id ?? null, ErrorCode.HeaderMismatch, `Header mismatch: ${mismatch} is missing or differs from the body`),
      };
  }
  if (id === undefined) return { status: 202 };

  const done = (result: Record<string, unknown>): McpReply => ({
    status: 200,
    body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result },
  });
  const capabilities = { tools: { listChanged: false } };
  const serverInfo = { name: server.name, version: server.version };
  switch (method) {
    case 'initialize': {
      const requested = params.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' && (LEGACY_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : LEGACY_VERSIONS[0];
      return done({ protocolVersion, capabilities, serverInfo, instructions: server.instructions });
    }
    case 'server/discover':
      return done({
        supportedVersions: SUPPORTED,
        capabilities,
        instructions: server.instructions,
        _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo },
      });
    case 'ping':
      return done({});
    case 'tools/list':
      return done({ tools: toolList(tools) });
    case 'tools/call': {
      const callParams = CallParams.safeParse(params);
      const tool = callParams.success ? tools.find((t) => t.name === callParams.data.name) : undefined;
      if (!callParams.success || !tool)
        return {
          status: 200,
          body: failure(id, ErrorCode.InvalidParams, `Unknown tool: ${String(params.name)}`),
        };
      const args = tool.input.safeParse(callParams.data.arguments ?? {});
      const outcome: ToolResult = args.success
        ? await call(tool.name, args.data)
        : { ok: false, error: 'invalid_arguments: ' + z.prettifyError(args.error) };
      if (!outcome.ok)
        return done({ content: [{ type: 'text', text: outcome.error }], isError: true });
      return done({
        content: [{ type: 'text', text: JSON.stringify(outcome.data) }],
        structuredContent: outcome.data,
        isError: false,
      });
    }
    default:
      return {
        status: modern ? 404 : 200,
        body: failure(id, ErrorCode.MethodNotFound, `Method not found: ${method}`),
      };
  }
}
