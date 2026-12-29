import { expect, test } from 'vitest';
import { app } from './app';
import { channelOf } from './version';

test('/healthz reports the stamped version and its channel', async () => {
  const res = await app.request('/healthz', {}, { VERSION: '0.1.0-nightly.20261213.1' });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    ok: true,
    name: 'concurrent',
    version: '0.1.0-nightly.20261213.1',
    channel: 'nightly',
  });
});

test('/llms.txt sends an agent to this server and to the docs of its version', async () => {
  const read = async (VERSION: string) => (await app.request('https://a.example/llms.txt', {}, { VERSION })).text();
  const nightly = await read('0.1.0-nightly.20261213.1');
  expect(nightly).toContain('`https://a.example/mcp`');
  expect(nightly).toContain('(https://docs.concurrent.sigterm.vodka/nightly/developers/agents.md)');
  expect(await read('0.1.0')).toContain('(https://docs.concurrent.sigterm.vodka/developers/agents.md)');
});

test('the channel comes from the version string', () => {
  expect(channelOf('0.3.0-nightly.20261126.57')).toBe('nightly');
  expect(channelOf('0.3.0')).toBe('stable');
  expect(channelOf('0.0.0-dev')).toBe('dev');
});

test('the OpenAPI document has every route, and no other', async () => {
  const { paths } = (await (await app.request('/openapi.json')).json()) as { paths: Record<string, object> };
  const written = Object.entries(paths).flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`));
  const real = app.routes.filter(({ method }) => method !== 'ALL').map(({ method, path }) => `${method} ${path.replace(/:(\w+)/g, '{$1}')}`);
  // It takes any method, to refuse the others itself.
  const button = 'POST /b/{key}';
  // What the firmware of a hub asks of its server.
  const hub = ['/1', '/1/device/self', '/2/device/assignLCG', '/2/ws/hub'].map((path) => 'GET ' + path);
  const known = [
    ...hub,
    ...['/', '/*', '/g/*', '/privacy', '/terms', '/oauth/authorize', '/llms.txt', '/.well-known/assetlinks.json', '/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/mcp'].map((path) => 'GET ' + path),
    'POST /mcp',
    'DELETE /mcp',
    'POST /hooks/{webhookId}',
  ];
  expect([...written, ...known].sort()).toEqual([...new Set([...real, button])].sort());
});
