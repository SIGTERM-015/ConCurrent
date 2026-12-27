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
  expect(nightly).toContain('(https://docs.concurrent.sigterm.vodka/nightly/agents.md)');
  expect(await read('0.1.0')).toContain('(https://docs.concurrent.sigterm.vodka/agents.md)');
});

test('the channel comes from the version string', () => {
  expect(channelOf('0.3.0-nightly.20261126.57')).toBe('nightly');
  expect(channelOf('0.3.0')).toBe('stable');
  expect(channelOf('0.0.0-dev')).toBe('dev');
});
