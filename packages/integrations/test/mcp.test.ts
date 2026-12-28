import { describe, expect, it } from 'vitest';
import { handleMcp, type ToolResult } from '../src/mcp';
import { TOOLS } from '../src/tools';

const server = { name: 'concurrent', version: '1.2.3', instructions: 'Be careful.' };
const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
const calls: [string, unknown][] = [];
const run = async (name: string, args: unknown): Promise<ToolResult> => {
  calls.push([name, args]);
  return name === 'stop' ? { ok: true, data: { acknowledgedLevel: 0 } } : { ok: false, error: 'mode_denied' };
};
function modern(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const all: Record<string, string> = {
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
    ...headers,
  };
  return handleMcp(
    { header: (n) => all[n.toLowerCase()], body: { jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: meta } } },
    server,
    TOOLS,
    run,
  );
}

describe('MCP endpoint', () => {
  it('lists the six tools with schemas and hints', async () => {
    const reply = await modern('tools/list');
    expect(reply.status).toBe(200);
    const tools = (reply.body as { result: { resultType: string; tools: Record<string, unknown>[] } }).result;
    expect(tools.resultType).toBe('complete');
    expect(tools.tools.map((t) => t.name)).toEqual([
      'list_devices',
      'get_device_state',
      'send_command',
      'stop',
      'list_members',
      'set_grant',
    ]);
    const send = tools.tools[2]!;
    expect(send.inputSchema).toEqual({
      type: 'object',
      properties: {
        deviceId: { type: 'string', minLength: 1, maxLength: 256, description: 'Device id, as returned by list_devices' },
        mode: {
          type: 'string',
          enum: ['vibrate', 'sound', 'shock'],
          description: 'vibrate, sound (beep) or shock (electrostimulation)',
        },
        intensity: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Requested intensity, 0 to 100. The grant cap may lower it.',
        },
        durationMs: {
          type: 'integer',
          exclusiveMinimum: 0,
          maximum: 60000,
          description: 'Requested duration in milliseconds. The grant cap may lower it.',
        },
        warn: {
          type: 'integer',
          minimum: 0,
          maximum: 86400,
          description: 'A short vibration one second before a shock, at most once every this many seconds. 0 is before every shock. The owner may already require it.',
        },
      },
      required: ['deviceId', 'mode', 'intensity', 'durationMs'],
      additionalProperties: false,
    });
    expect(send.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(send.description).toContain('real person');
    expect(send.description).toContain('enforces');
  });

  it('reports tool refusals as tool errors and validates arguments first', async () => {
    calls.length = 0;
    const denied = await modern('tools/call', {
      name: 'send_command',
      arguments: { deviceId: 'd', mode: 'shock', intensity: 50, durationMs: 1000 },
    });
    expect(denied).toEqual({
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: 7,
        result: { resultType: 'complete', content: [{ type: 'text', text: 'mode_denied' }], isError: true },
      },
    });
    const invalid = await modern('tools/call', { name: 'send_command', arguments: { deviceId: 'd', mode: 'zap' } });
    expect((invalid.body as { result: { isError: boolean } }).result.isError).toBe(true);
    expect(calls).toEqual([['send_command', { deviceId: 'd', mode: 'shock', intensity: 50, durationMs: 1000 }]]);
  });

  it('rejects header mismatches, unknown versions and unknown methods', async () => {
    expect(await modern('tools/list', {}, { 'mcp-method': 'tools/call' })).toEqual({
      status: 400,
      body: {
        jsonrpc: '2.0',
        id: 7,
        error: { code: -32020, message: 'Header mismatch: Mcp-Method is missing or differs from the body' },
      },
    });
    const name = await modern('tools/call', { name: 'stop', arguments: { deviceId: 'd' } }, { 'mcp-name': '=?base64?c3RvcA==?=' });
    expect((name.body as { result: { isError: boolean } }).result.isError).toBe(false);
    expect((await modern('resources/list')).status).toBe(404);
    const old = await handleMcp(
      {
        header: () => '2026-07-28',
        body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2024-01-01' } } },
      },
      server,
      TOOLS,
      run,
    );
    expect(old.status).toBe(400);
    expect((old.body as { error: { code: number } }).error.code).toBe(-32022);
  });

  it('serves legacy clients through initialize and answers notifications with 202', async () => {
    const legacy = (body: unknown) => handleMcp({ header: () => undefined, body }, server, TOOLS, run);
    expect(
      await legacy({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } }),
    ).toEqual({
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'concurrent', version: '1.2.3' },
          instructions: 'Be careful.',
        },
      },
    });
    expect(await legacy({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202 });
  });
});
