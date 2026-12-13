import { describe, expect, it } from 'vitest';
import { createDriver, PiShockDriver } from '../src/index.ts';
import { createFakeServer, jsonResponse, textResponse } from './fake-server.ts';

const BASE_CONFIG = {
  kind: 'pishock' as const,
  username: 'alice',
  apiKey: 'secret-pishock-key-999',
  shareCode: 'SHARE123456',
  logName: 'ConCurrentTest',
};

describe('PiShockDriver', () => {
  it('sends a shock command with exact URL, method, headers and JSON body', async () => {
    const server = createFakeServer(() => textResponse('Operation Succeeded.', 200));
    const driver = createDriver(BASE_CONFIG, { fetch: server.fetch });

    const res = await driver.send({ mode: 'shock', intensity: 42, durationMs: 2500 });

    expect(res).toEqual({ ok: true });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toEqual({
      method: 'POST',
      url: 'https://do.pishock.com/api/apioperate/',
      headers: {
        'content-type': 'application/json',
      },
      body: {
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
        Name: 'ConCurrentTest',
        Op: 0,
        Duration: 2,
        Intensity: 42,
      },
      rawBody: JSON.stringify({
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
        Name: 'ConCurrentTest',
        Op: 0,
        Duration: 2,
        Intensity: 42,
      }),
    });
  });

  it('sends vibrate (Op 1) and sound/beep (Op 2 without Intensity)', async () => {
    const server = createFakeServer(() => textResponse('Operation Attempted.', 200));
    const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const vibRes = await driver.send({ mode: 'vibrate', intensity: 65, durationMs: 3000 });
    const soundRes = await driver.send({ mode: 'sound', intensity: 99, durationMs: 1200 });

    expect(vibRes).toEqual({ ok: true });
    expect(soundRes).toEqual({ ok: true });
    expect(server.requests[0]?.body).toEqual({
      Username: 'alice',
      Apikey: 'secret-pishock-key-999',
      Code: 'SHARE123456',
      Name: 'ConCurrentTest',
      Op: 1,
      Duration: 3,
      Intensity: 65,
    });
    expect(server.requests[1]?.body).toEqual({
      Username: 'alice',
      Apikey: 'secret-pishock-key-999',
      Code: 'SHARE123456',
      Name: 'ConCurrentTest',
      Op: 2,
      Duration: 1,
    });
  });

  it('clamps intensity to 0..100 and duration to 1..15 seconds without exceeding requested values', async () => {
    const server = createFakeServer(() => textResponse('Operation Succeeded.', 200));
    const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const overRes = await driver.send({ mode: 'shock', intensity: 150.9, durationMs: 99_999 });
    expect(overRes).toEqual({ ok: true });
    expect(server.requests[0]?.body).toEqual({
      Username: 'alice',
      Apikey: 'secret-pishock-key-999',
      Code: 'SHARE123456',
      Name: 'ConCurrentTest',
      Op: 0,
      Duration: 15,
      Intensity: 100,
    });

    const fractionalRes = await driver.send({ mode: 'vibrate', intensity: 33.9, durationMs: 1999 });
    expect(fractionalRes).toEqual({ ok: true });
    expect(server.requests[1]?.body).toEqual({
      Username: 'alice',
      Apikey: 'secret-pishock-key-999',
      Code: 'SHARE123456',
      Name: 'ConCurrentTest',
      Op: 1,
      Duration: 1,
      Intensity: 33,
    });

    const zeroIntensityRes = await driver.send({ mode: 'shock', intensity: 0, durationMs: 2000 });
    expect(zeroIntensityRes).toEqual({ ok: true });
    expect(server.requests).toHaveLength(2);

    const shortDurationRes = await driver.send({ mode: 'shock', intensity: 20, durationMs: 500 });
    expect(shortDurationRes).toEqual({
      ok: false,
      error: 'PiShock HTTP API requires a duration of at least 1000 ms (1 second)',
    });
    expect(server.requests).toHaveLength(2);
  });

  it('maps HTTP 401, 404, 429, 5xx and network failures into safe DriverResult without leaking secrets', async () => {
    const cases: Array<{ status: number; expected: string }> = [
      { status: 401, expected: 'PiShock authentication failed (HTTP 401)' },
      { status: 404, expected: 'PiShock device or share not found (HTTP 404)' },
      { status: 429, expected: 'PiShock rate limited (HTTP 429)' },
      { status: 500, expected: 'PiShock server error (HTTP 500)' },
      { status: 503, expected: 'PiShock server error (HTTP 503)' },
    ];

    for (const { status, expected } of cases) {
      const server = createFakeServer(() =>
        textResponse(`raw error containing ${BASE_CONFIG.apiKey} ${BASE_CONFIG.shareCode}`, status),
      );
      const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });
      const res = await driver.send({ mode: 'vibrate', intensity: 10, durationMs: 1000 });

      expect(res).toEqual({ ok: false, error: expected });
      if (!res.ok) {
        expect(res.error).not.toContain(BASE_CONFIG.apiKey);
        expect(res.error).not.toContain(BASE_CONFIG.shareCode);
        expect(res.error).not.toContain(BASE_CONFIG.username);
      }
    }

    const failingServer = createFakeServer(() => {
      throw new Error(`connect ECONNREFUSED key=${BASE_CONFIG.apiKey} code=${BASE_CONFIG.shareCode}`);
    });
    const driver = new PiShockDriver(BASE_CONFIG, { fetch: failingServer.fetch });
    const netRes = await driver.send({ mode: 'shock', intensity: 20, durationMs: 1000 });
    expect(netRes).toEqual({
      ok: false,
      error: 'PiShock network error: connect ECONNREFUSED key=[REDACTED] code=[REDACTED]',
    });
  });

  it('maps PiShock 200 text/plain error messages into DriverResult', async () => {
    const cases: Array<{ body: string; expected: string }> = [
      { body: 'Not Authorized.', expected: 'PiShock authentication failed' },
      { body: "This code doesn't exist.", expected: 'PiShock share code not found' },
      { body: 'Shocker is Paused, unable to send command.', expected: 'PiShock shocker is paused' },
      { body: 'Device currently not connected.', expected: 'PiShock device is offline' },
    ];

    for (const { body, expected } of cases) {
      const server = createFakeServer(() => textResponse(body, 200));
      const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });
      const res = await driver.send({ mode: 'shock', intensity: 10, durationMs: 1000 });
      expect(res).toEqual({ ok: false, error: expected });
    }
  });

  it('attempts stop() even after a failed send()', async () => {
    const server = createFakeServer((_req, index) => {
      if (index === 0) {
        throw new Error('upstream timeout');
      }
      return textResponse('Operation Succeeded.', 200);
    });
    const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const sendRes = await driver.send({ mode: 'shock', intensity: 50, durationMs: 2000 });
    expect(sendRes).toEqual({ ok: false, error: 'PiShock network error: upstream timeout' });

    const stopRes = await driver.stop();
    expect(stopRes).toEqual({ ok: true });
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]).toEqual({
      method: 'POST',
      url: 'https://do.pishock.com/api/apioperate/',
      headers: {
        'content-type': 'application/json',
      },
      body: {
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
        Name: 'ConCurrentTest',
        Op: 1,
        Duration: 1,
        Intensity: 0,
      },
      rawBody: JSON.stringify({
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
        Name: 'ConCurrentTest',
        Op: 1,
        Duration: 1,
        Intensity: 0,
      }),
    });
  });

  it('queries POST /api/GetShockerInfo for status() and omits battery', async () => {
    const server = createFakeServer(() =>
      jsonResponse({
        clientId: 1234,
        id: 5678,
        name: 'Collar 1',
        paused: false,
        maxIntensity: 100,
        maxDuration: 15,
        online: true,
      }),
    );
    const driver = new PiShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const status = await driver.status();
    expect(status).toEqual({ online: true });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toEqual({
      method: 'POST',
      url: 'https://do.pishock.com/api/GetShockerInfo',
      headers: {
        'content-type': 'application/json',
      },
      body: {
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
      },
      rawBody: JSON.stringify({
        Username: 'alice',
        Apikey: 'secret-pishock-key-999',
        Code: 'SHARE123456',
      }),
    });

    const offlineServer = createFakeServer(() => jsonResponse({ online: false }, 200));
    const offlineDriver = new PiShockDriver(BASE_CONFIG, { fetch: offlineServer.fetch });
    expect(await offlineDriver.status()).toEqual({ online: false });

    const errorServer = createFakeServer(() => textResponse('fail', 500));
    const errorDriver = new PiShockDriver(BASE_CONFIG, { fetch: errorServer.fetch });
    expect(await errorDriver.status()).toEqual({ online: false });
  });
});
