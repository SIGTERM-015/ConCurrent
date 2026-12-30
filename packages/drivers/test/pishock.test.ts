import { describe, expect, it } from 'vitest';
import type { Account } from '@concurrent/core';
import { createDriver, listShockers, numberOf } from '../src/index.ts';
import { createFakeServer, jsonResponse } from './fake-server.ts';

const account: Account = { kind: 'pishock', username: 'ada', apiKey: 'pi-secret-key' };
const sent = () => new Response(null, { status: 204 });
const owned = { HubId: 1, ShockerId: 1001, Name: 'Collar', IsV3: true, CanBeep: true, CanVibrate: true, CanShock: true, CanPause: false, MaxDuration: 15, MaxIntensity: 100 };
const shared = { ShareCode: 'AB12', Name: 'Banda', OwnedBy: 'vera', IsV3: true, Paused: false, SharePaused: false, Locked: false, Id: 7 };

describe('PiShock', () => {
  it('sends an owned shocker command in milliseconds with the key in headers', async () => {
    const server = createFakeServer(sent);
    const driver = createDriver(account, 'shocker:1001', server);
    expect(await driver.send({ mode: 'shock', intensity: 45, durationMs: 1000 })).toEqual({ ok: true });
    expect(server.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.pishock.com/Shockers/OperateById/1001',
      headers: { 'x-pishock-api-key': 'pi-secret-key', 'x-pishock-userid': 'ada', 'content-type': 'application/json' },
      body: { AgentName: 'ConCurrent', Operation: 0, Intensity: 45, Duration: 1000, IntensityAsPercentage: false },
    });
  });

  it.each([
    ['shock', 0],
    ['vibrate', 1],
    ['sound', 2],
  ] as const)('sends %s as operation %i through a share code', async (mode, operation) => {
    const server = createFakeServer(sent);
    await createDriver(account, 'share:AB12', server).send({ mode, intensity: 20, durationMs: 500 });
    expect(server.requests[0]).toMatchObject({
      url: 'https://api.pishock.com/Shockers/OperateByShare/AB12',
      body: { Operation: operation, Duration: 500 },
    });
  });

  it('caps a command at 15 s and refuses one too short to deliver', async () => {
    const server = createFakeServer(sent);
    const driver = createDriver(account, 'shocker:1', server);
    await driver.send({ mode: 'vibrate', intensity: 10, durationMs: 60_000 });
    expect(server.requests[0]).toMatchObject({ body: { Duration: 15_000 } });
    expect(await driver.send({ mode: 'vibrate', intensity: 10, durationMs: 15 })).toEqual({
      ok: false,
      error: 'PiShock needs at least 16 ms',
    });
    expect(server.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('stops with the shortest vibration at zero, never a shock', async () => {
    const server = createFakeServer(sent);
    expect(await createDriver(account, 'shocker:1001', server).stop()).toEqual({ ok: true });
    expect(server.requests[0]).toMatchObject({ body: { Operation: 1, Intensity: 0, Duration: 16 } });
  });

  it('says that a share without vibration cannot be stopped', async () => {
    const server = createFakeServer(() => new Response(null, { status: 405 }));
    expect(await createDriver(account, 'share:AB12', server).stop()).toEqual({
      ok: false,
      error: 'PiShock share must allow vibration, because stopping uses it (HTTP 405)',
    });
  });

  it.each([
    [401, 'PiShock authentication failed (HTTP 401)', {}],
    [403, 'PiShock permission denied (HTTP 403)', { refused: true }],
    [404, 'PiShock shocker not found (HTTP 404)', {}],
    [405, 'PiShock share does not allow this mode (HTTP 405)', { refused: true }],
    [406, 'PiShock hub needs V3 firmware (HTTP 406)', {}],
    [410, 'PiShock share is locked (HTTP 410)', { refused: true }],
    [412, 'PiShock intensity is above the limit set in PiShock (HTTP 412)', { refused: true }],
    [416, 'PiShock duration is above the limit set in PiShock (HTTP 416)', { refused: true }],
    // Nobody knows how long this one lasts, so it is a failure like any other.
    [429, 'PiShock rate limited (HTTP 429)', {}],
    // It may have got there all the same.
    [500, 'PiShock server error (HTTP 500)', { unsure: true }],
    [503, 'PiShock shocker or share is paused (HTTP 503)', { refused: true }],
  ])('explains HTTP %i without leaking the key, and says whether somebody refused it', async (status, error, more) => {
    const server = createFakeServer(() => new Response('pi-secret-key', { status }));
    expect(await createDriver(account, 'shocker:1', server).send({ mode: 'shock', intensity: 1, durationMs: 100 })).toEqual({ ok: false, error, ...more });
  });

  it('says that a command without an answer may have been felt all the same', async () => {
    const server = createFakeServer(() => {
      throw new Error('pi-secret-key');
    });
    expect(await createDriver(account, 'shocker:1', server).send({ mode: 'vibrate', intensity: 1, durationMs: 100 })).toEqual({ ok: false, error: 'PiShock did not answer', unsure: true });
  });

  it('knows the number of a shocker in its hub, and asks PiShock only for the one of a share', async () => {
    const shares = createFakeServer(() => jsonResponse([{ ...shared, ClientId: 3 }]));
    expect(await numberOf(account, 'shocker:1001', shares)).toEqual({ ok: true, number: 1001 });
    expect(shares.requests).toHaveLength(0);
    expect(await numberOf(account, 'share:AB12', shares)).toEqual({ ok: true, number: 7 });
    expect(await numberOf(account, 'share:CD34', shares)).toEqual({ ok: true, number: null });
    expect(await numberOf(account, 'share:AB12', createFakeServer(() => new Response(null, { status: 500 })))).toMatchObject({ ok: false });
  });

  it('lists own and shared shockers with the reason they cannot be used', async () => {
    const server = createFakeServer((req) =>
      req.url.endsWith('/Shockers')
        ? jsonResponse([owned, { ...owned, ShockerId: 1002, Name: 'Viejo', IsV3: false }])
        : jsonResponse([shared, { ...shared, ShareCode: 'CD34', SharePaused: true }]),
    );
    expect(await listShockers(account, server)).toEqual({
      ok: true,
      shockers: [
        { remoteId: 'shocker:1001', name: 'Collar', shared: false, number: 1001, problem: null },
        { remoteId: 'shocker:1002', name: 'Viejo', shared: false, number: 1002, problem: 'old_firmware' },
        { remoteId: 'share:AB12', name: 'Banda (vera)', shared: true, number: 7, problem: null },
        { remoteId: 'share:CD34', name: 'Banda (vera)', shared: true, number: 7, problem: 'paused' },
      ],
    });
  });

  it('lists shares alone when the account owns no shocker', async () => {
    const server = createFakeServer((req) => (req.url.endsWith('/Shockers') ? new Response(null, { status: 404 }) : jsonResponse([shared])));
    expect(await listShockers(account, server)).toMatchObject({ ok: true, shockers: [{ remoteId: 'share:AB12' }] });
  });

  it('reports wrong credentials and unexpected answers when listing', async () => {
    expect(await listShockers(account, createFakeServer(() => new Response(null, { status: 401 })))).toEqual({
      ok: false,
      error: 'PiShock authentication failed (HTTP 401)',
    });
    expect(await listShockers(account, createFakeServer(() => jsonResponse({ hello: 1 })))).toEqual({
      ok: false,
      error: 'PiShock sent an unexpected answer',
    });
  });

  it('admits it cannot tell whether a hub is online', async () => {
    expect(await createDriver(account, 'shocker:1', createFakeServer(sent)).status()).toEqual({ online: null });
  });

  it('refuses a remote id of another provider', () => {
    expect(() => createDriver(account, '11111111-2222-4333-8444-555555555555')).toThrow();
  });
});
