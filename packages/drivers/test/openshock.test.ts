import { describe, expect, it } from 'vitest';
import type { Account } from '@concurrent/core';
import { createDriver, listShockers, timingFor } from '../src/index.ts';
import { createFakeServer, jsonResponse } from './fake-server.ts';

const account: Account = { kind: 'openshock', apiToken: 'os-secret-token' };
const id = '11111111-2222-4333-8444-555555555555';
const hub = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const ok = () => jsonResponse({ message: 'Successfully sent control messages' });

describe('OpenShock', () => {
  it.each([
    ['shock', 'Shock'],
    ['vibrate', 'Vibrate'],
    ['sound', 'Sound'],
  ] as const)('sends %s as %s', async (mode, type) => {
    const server = createFakeServer(ok);
    expect(await createDriver(account, id, server).send({ mode, intensity: 45, durationMs: 1200 })).toEqual({ ok: true });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.openshock.app/2/shockers/control',
      headers: { 'open-shock-token': 'os-secret-token', 'user-agent': 'ConCurrent/0.1 (+https://github.com/SIGTERM-015/ConCurrent)' },
      body: { shocks: [{ id, type, intensity: 45, duration: 1200, exclusive: false }], customName: 'ConCurrent' },
    });
  });

  it('stops with a real Stop that overrides other apps', async () => {
    const server = createFakeServer(ok);
    expect(await createDriver(account, id, server).stop()).toEqual({ ok: true });
    expect(server.requests[0]).toMatchObject({ body: { shocks: [{ id, type: 'Stop', intensity: 0, duration: 300, exclusive: true }] } });
  });

  it('refuses a command shorter than the API accepts', async () => {
    const server = createFakeServer(ok);
    expect(await createDriver(account, id, server).send({ mode: 'vibrate', intensity: 5, durationMs: 299 })).toEqual({
      ok: false,
      error: 'OpenShock needs at least 300 ms',
    });
    expect(server.requests).toHaveLength(0);
  });

  it('leaves room for stops in the 120 requests per minute', () => {
    expect(60_000 / timingFor('openshock').renewMs).toBeLessThanOrEqual(60);
    expect(60_000 / timingFor('openshock').changeMs).toBeLessThanOrEqual(100);
  });

  it.each([
    [401, 'OpenShock authentication failed (HTTP 401)'],
    [403, 'OpenShock token lacks the permission to use shockers (HTTP 403)'],
    [412, 'OpenShock shocker is paused (HTTP 412)'],
    [429, 'OpenShock rate limited (HTTP 429)'],
  ])('explains HTTP %i without leaking the token', async (status, error) => {
    const server = createFakeServer(() => new Response('os-secret-token', { status }));
    expect(await createDriver(account, id, server).send({ mode: 'shock', intensity: 1, durationMs: 300 })).toEqual({ ok: false, error });
  });

  it('reports a network failure', async () => {
    const server = createFakeServer(() => {
      throw new Error('os-secret-token');
    });
    expect(await createDriver(account, id, server).stop()).toEqual({ ok: false, error: 'OpenShock did not answer' });
  });

  it('lists own and shared shockers', async () => {
    const shocker = { id, name: 'Collar', isPaused: false };
    const server = createFakeServer((req) =>
      jsonResponse(
        req.url.endsWith('/own')
          ? { message: '', data: [{ id: hub, name: 'Hub', shockers: [shocker] }] }
          : { message: '', data: [{ id: hub, name: 'vera', devices: [{ id: hub, name: 'Hub', shockers: [{ ...shocker, isPaused: true }] }] }] },
      ),
    );
    expect(await listShockers(account, server)).toEqual({
      ok: true,
      shockers: [
        { remoteId: id, name: 'Collar', shared: false, problem: null },
        { remoteId: id, name: 'Collar (vera)', shared: true, problem: 'paused' },
      ],
    });
  });

  it.each([
    [200, true],
    [404, false],
    [500, null],
  ])('reads a gateway answer of %i as online: %s', async (status, online) => {
    const server = createFakeServer((req) => (req.url.includes('/lcg') ? jsonResponse({}, status) : jsonResponse({ message: '', data: { device: hub } })));
    expect(await createDriver(account, id, server).status()).toEqual({ online });
  });

  it('uses a self-hosted address when given one', async () => {
    const server = createFakeServer(ok);
    await createDriver(account, id, { ...server, baseUrl: 'http://localhost:9000/' }).stop();
    expect(server.requests[0]?.url).toBe('http://localhost:9000/2/shockers/control');
  });
});
