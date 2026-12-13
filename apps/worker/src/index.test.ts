import { expect, test } from 'vitest';
import { app } from './index';
import { channelOf } from './version';

test('/healthz reports the build version and channel', async () => {
  const res = await app.request('/healthz');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, name: 'concurrent', version: '0.0.0-dev', channel: 'dev' });
});

test('the channel comes from the version string', () => {
  expect(channelOf('0.3.0-nightly.20261126.57')).toBe('nightly');
  expect(channelOf('0.3.0')).toBe('stable');
  expect(channelOf('0.0.0-dev')).toBe('dev');
});
