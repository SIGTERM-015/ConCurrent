import { describe, expect, it } from 'vitest';
import type { Account } from '@concurrent/core';
import { createDriver, greetOpenShock, listShockers, numberOf, radioOf, readText, timingFor } from '../src/index.ts';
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
    [401, 'OpenShock authentication failed (HTTP 401)', {}],
    [403, 'OpenShock token lacks the permission to use shockers (HTTP 403)', { refused: true }],
    [412, 'OpenShock shocker is paused (HTTP 412)', { refused: true }],
    [429, 'OpenShock rate limited (HTTP 429)', { limited: true }],
  ])('explains HTTP %i without leaking the token, and says whether somebody refused it', async (status, error, more) => {
    const server = createFakeServer(() => new Response('os-secret-token', { status }));
    expect(await createDriver(account, id, server).send({ mode: 'shock', intensity: 1, durationMs: 300 })).toEqual({ ok: false, error, ...more });
  });

  it('reports a network failure', async () => {
    const server = createFakeServer(() => {
      throw new Error('os-secret-token');
    });
    // It may have got there.
    expect(await createDriver(account, id, server).stop()).toEqual({ ok: false, error: 'OpenShock did not answer', unsure: true });
  });

  it('lists own and shared shockers', async () => {
    const shocker = { id, name: 'Collar', isPaused: false };
    const server = createFakeServer((req) =>
      jsonResponse(
        req.url.endsWith('/own')
          ? { message: '', data: [{ id: hub, name: 'Hub', shockers: [{ ...shocker, rfId: 12345 }] }] }
          : { message: '', data: [{ id: hub, name: 'vera', devices: [{ id: hub, name: 'Hub', shockers: [{ ...shocker, isPaused: true }] }] }] },
      ),
    );
    expect(await listShockers(account, server)).toEqual({
      ok: true,
      shockers: [
        { remoteId: id, name: 'Collar', shared: false, number: 12345, problem: null },
        { remoteId: id, name: 'Collar (vera)', shared: true, number: null, problem: 'paused' },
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

  it.each([
    ['CaiXianlin', 'caixianlin'],
    ['PetTrainer', 'petrainer'],
    ['Petrainer998DR', 'petrainer998dr'],
    ['WellturnT330', 'wellturnt330'],
  ])('says how a %s is called by radio, as its hub names it', async (model, name) => {
    const server = createFakeServer(() => jsonResponse({ message: '', data: { id, device: hub, name: 'Collar', isPaused: false, rfId: 12345, model } }));
    expect(await radioOf(account, id, server)).toEqual({ shocker: 12345, model: name });
    expect(server.requests).toMatchObject([{ method: 'GET', url: 'https://api.openshock.app/1/shockers/' + id, headers: { 'open-shock-token': 'os-secret-token' } }]);
    expect(await numberOf(account, id, server)).toEqual({ ok: true, number: 12345 });
  });

  it('says nothing by radio of a share, of a model nobody knows, and of a shocker of PiShock', async () => {
    expect(await radioOf(account, id, createFakeServer(() => jsonResponse({}, 404)))).toBeNull();
    expect(await radioOf(account, id, createFakeServer(() => jsonResponse({ data: { rfId: 1, model: 'Other' } })))).toBeNull();
    expect(await radioOf(account, id, createFakeServer(() => jsonResponse({ data: { model: 'CaiXianlin' } })))).toBeNull();
    const server = createFakeServer(ok);
    expect(await radioOf({ kind: 'pishock', username: 'ada', apiKey: 'key' }, 'shocker:1001', server)).toBeNull();
    expect(server.requests).toEqual([]);
  });

  it('tells a shocker whose number nobody says from an OpenShock that fails', async () => {
    expect(await numberOf(account, id, createFakeServer(() => jsonResponse({ data: { rfId: 1, model: 'Other' } })))).toEqual({ ok: true, number: 1 });
    expect(await numberOf(account, id, createFakeServer(() => jsonResponse({}, 404)))).toEqual({ ok: true, number: null });
    for (const status of [401, 429, 500]) expect(await numberOf(account, id, createFakeServer(() => jsonResponse({}, status)))).toMatchObject({ ok: false });
    expect(await numberOf(account, id, createFakeServer(() => jsonResponse({ data: { model: 'CaiXianlin' } })))).toMatchObject({ ok: false });
  });

  it('uses a self-hosted address when given one', async () => {
    const server = createFakeServer(ok);
    await createDriver(account, id, { ...server, baseUrl: 'http://localhost:9000/' }).stop();
    expect(server.requests[0]?.url).toBe('http://localhost:9000/2/shockers/control');
  });
});

describe('an OpenShock server of their own', () => {
  const HOME = 'https://shock.example:8443';
  const own: Account = { ...account, server: HOME };
  const answers = (url: string) =>
    url.endsWith('/lcg') ? {} : url.endsWith('/shockers/' + id) ? { data: { device: hub, rfId: 7, model: 'D80' } } : { data: [] };

  it('gets every request of its account, and OpenShock none', async () => {
    const server = createFakeServer((req) => jsonResponse(answers(req.url)));
    // What the tests put in the place of OpenShock does not count either.
    const deps = { ...server, baseUrl: 'https://stand-in.example' };
    const driver = createDriver(own, id, deps);
    expect(await driver.send({ mode: 'vibrate', intensity: 5, durationMs: 300 })).toEqual({ ok: true });
    expect(await driver.stop()).toEqual({ ok: true });
    expect(await driver.status()).toEqual({ online: true });
    expect(await radioOf(own, id, deps)).toEqual({ shocker: 7, model: 'd80' });
    expect(await listShockers(own, deps)).toEqual({ ok: true, shockers: [] });
    expect(server.requests.map((r) => r.url)).toEqual(
      ['/2/shockers/control', '/2/shockers/control', '/1/shockers/' + id, '/2/devices/' + hub + '/lcg', '/1/shockers/' + id, '/1/shockers/own', '/1/shockers/shared'].map((path) => HOME + path),
    );
    expect(server.requests.every((r) => r.headers['open-shock-token'] === 'os-secret-token')).toBe(true);
  });

  it('is asked what it is without the token', async () => {
    const server = createFakeServer(() => jsonResponse({ message: 'OpenShock', data: { version: '4.0.0' } }));
    expect(await greetOpenShock(HOME, server)).toEqual({ ok: true });
    expect(server.requests).toMatchObject([{ method: 'GET', url: HOME + '/1' }]);
    expect(server.requests[0]?.headers).not.toHaveProperty('open-shock-token');
  });

  it.each([
    ['another program', () => jsonResponse({ message: 'Hello' }), 'OpenShock is not at this address'],
    ['a page', () => new Response('<html>secret'), 'OpenShock is not at this address'],
    ['a missing page', () => new Response('secret', { status: 404 }), 'OpenShock is not at this address'],
    ['a redirect', () => new Response(null, { status: 302, headers: { Location: 'https://inside.example/1' } }), 'OpenShock is not at this address'],
    ['nobody', () => Promise.reject(new Error('secret')), 'OpenShock did not answer'],
  ])('is told apart from %s', async (_, answer, error) => {
    const server = createFakeServer(answer);
    expect(await greetOpenShock(HOME, server)).toEqual({ ok: false, error });
    expect(server.requests).toHaveLength(1);
  });

  it('is never followed anywhere else, and has a limit on its time', async () => {
    const seen: (RequestInit | undefined)[] = [];
    const fetch = async (_: unknown, init?: RequestInit) => (seen.push(init), new Response('os-secret-token', { status: 307, headers: { Location: 'https://inside.example/' } }));
    expect(await createDriver(own, id, { fetch }).stop()).toEqual({ ok: false, error: 'OpenShock request failed (HTTP 307)' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.redirect).toBe('manual');
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('may not answer with more than a list of shockers can have, and what is left is not read', async () => {
    let sent = 0;
    let ended = false;
    const flood = () =>
      new Response(
        new ReadableStream({
          pull: (c) => (sent++, c.enqueue(new Uint8Array(64 * 1024).fill(32))),
          cancel: () => void (ended = true),
        }),
      );
    expect(await listShockers(own, createFakeServer(flood))).toEqual({ ok: false, error: 'OpenShock sent an unexpected answer' });
    expect(ended).toBe(true);
    // Two lists, of 256 KiB each at most.
    expect(sent).toBeLessThan(16);
  });

  it('that begins an answer and never ends it is over when the time is', async () => {
    let ended = false;
    const endless = new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([123])), cancel: () => void (ended = true) }));
    await expect(readText(endless, 100, AbortSignal.timeout(50))).rejects.toThrow();
    expect(ended).toBe(true);
    expect(await readText(new Response('ñandú'), 7, AbortSignal.timeout(50))).toBe('ñandú');
    expect(await readText(new Response('ñandú'), 6, AbortSignal.timeout(50))).toBeNull();
  });
});
