import { describe, expect, it } from 'vitest';
import {
  createDriver,
  DEFAULT_OPENSHOCK_USER_AGENT,
  OpenShockDriver,
} from '../src/index.ts';
import { createFakeServer, jsonResponse, textResponse } from './fake-server.ts';

const SHOCKER_ID = '11111111-2222-4333-8444-555555555555';
const DEVICE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const BASE_CONFIG = {
  kind: 'openshock' as const,
  apiToken: 'os-secret-token-xyz-123456',
  shockerId: SHOCKER_ID,
  customName: 'ConCurrent',
};

describe('OpenShockDriver', () => {
  it('sends a shock command to POST /2/shockers/control with exact headers and JSON body', async () => {
    const server = createFakeServer(() =>
      jsonResponse({ message: 'Successfully sent control messages' }, 200),
    );
    const driver = createDriver(BASE_CONFIG, { fetch: server.fetch });

    const res = await driver.send({ mode: 'shock', intensity: 45, durationMs: 1200 });

    expect(res).toEqual({ ok: true });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toEqual({
      method: 'POST',
      url: 'https://api.openshock.app/2/shockers/control',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'open-shock-token': 'os-secret-token-xyz-123456',
        'user-agent': DEFAULT_OPENSHOCK_USER_AGENT,
      },
      body: {
        shocks: [
          {
            id: SHOCKER_ID,
            type: 'Shock',
            intensity: 45,
            duration: 1200,
            exclusive: false,
          },
        ],
        customName: 'ConCurrent',
      },
      rawBody: JSON.stringify({
        shocks: [
          {
            id: SHOCKER_ID,
            type: 'Shock',
            intensity: 45,
            duration: 1200,
            exclusive: false,
          },
        ],
        customName: 'ConCurrent',
      }),
    });
  });

  it('maps vibrate and sound modes to Vibrate and Sound control types', async () => {
    const server = createFakeServer(() =>
      jsonResponse({ message: 'Successfully sent control messages' }, 200),
    );
    const driver = new OpenShockDriver(
      {
        kind: 'openshock',
        apiToken: BASE_CONFIG.apiToken,
        shockerId: SHOCKER_ID,
      },
      { fetch: server.fetch },
    );

    expect(await driver.send({ mode: 'vibrate', intensity: 30, durationMs: 500 })).toEqual({
      ok: true,
    });
    expect(await driver.send({ mode: 'sound', intensity: 0, durationMs: 300 })).toEqual({
      ok: true,
    });

    expect(server.requests[0]?.body).toEqual({
      shocks: [
        {
          id: SHOCKER_ID,
          type: 'Vibrate',
          intensity: 30,
          duration: 500,
          exclusive: false,
        },
      ],
    });
    expect(server.requests[1]?.body).toEqual({
      shocks: [
        {
          id: SHOCKER_ID,
          type: 'Sound',
          intensity: 0,
          duration: 300,
          exclusive: false,
        },
      ],
    });
  });

  it('clamps intensity to 0..100 and duration to 300..65535 ms without exceeding requested values', async () => {
    const server = createFakeServer(() => jsonResponse({ message: 'ok' }, 200));
    const driver = new OpenShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const clamped = await driver.send({ mode: 'shock', intensity: 140.8, durationMs: 90_000.9 });
    expect(clamped).toEqual({ ok: true });
    expect(server.requests[0]?.body).toEqual({
      shocks: [
        {
          id: SHOCKER_ID,
          type: 'Shock',
          intensity: 100,
          duration: 65535,
          exclusive: false,
        },
      ],
      customName: 'ConCurrent',
    });

    const zeroShock = await driver.send({ mode: 'shock', intensity: 0, durationMs: 1000 });
    expect(zeroShock).toEqual({ ok: true });
    expect(server.requests).toHaveLength(1);

    const tooShort = await driver.send({ mode: 'vibrate', intensity: 25, durationMs: 299 });
    expect(tooShort).toEqual({
      ok: false,
      error: 'OpenShock API requires a duration of at least 300 ms',
    });
    expect(server.requests).toHaveLength(1);
  });

  it('maps HTTP 401, 403, 404, 412, 429, 5xx and network failures without leaking apiToken', async () => {
    const cases: Array<{ status: number; expected: string }> = [
      { status: 401, expected: 'OpenShock authentication failed (HTTP 401)' },
      { status: 403, expected: 'OpenShock permission denied (HTTP 403)' },
      { status: 404, expected: 'OpenShock device or share not found (HTTP 404)' },
      { status: 412, expected: 'OpenShock shocker is paused (HTTP 412)' },
      { status: 429, expected: 'OpenShock rate limited (HTTP 429)' },
      { status: 500, expected: 'OpenShock server error (HTTP 500)' },
      { status: 502, expected: 'OpenShock server error (HTTP 502)' },
    ];

    for (const { status, expected } of cases) {
      const server = createFakeServer(() =>
        jsonResponse({ title: `token=${BASE_CONFIG.apiToken}`, status }, status),
      );
      const driver = new OpenShockDriver(BASE_CONFIG, { fetch: server.fetch });
      const res = await driver.send({ mode: 'vibrate', intensity: 20, durationMs: 500 });

      expect(res).toEqual({ ok: false, error: expected });
      if (!res.ok) {
        expect(res.error).not.toContain(BASE_CONFIG.apiToken);
      }
    }

    const netServer = createFakeServer(() => {
      throw new Error(`fetch failed with token ${BASE_CONFIG.apiToken}`);
    });
    const driver = new OpenShockDriver(BASE_CONFIG, { fetch: netServer.fetch });
    const netRes = await driver.send({ mode: 'shock', intensity: 10, durationMs: 300 });
    expect(netRes).toEqual({
      ok: false,
      error: 'OpenShock network error: fetch failed with token [REDACTED]',
    });
  });

  it('attempts stop() with type Stop and exclusive=true even after a failed send()', async () => {
    const server = createFakeServer((_req, index) => {
      if (index === 0) {
        return textResponse('gateway down', 503);
      }
      return jsonResponse({ message: 'Successfully sent control messages' }, 200);
    });
    const driver = new OpenShockDriver(BASE_CONFIG, { fetch: server.fetch });

    const sendRes = await driver.send({ mode: 'shock', intensity: 40, durationMs: 1000 });
    expect(sendRes).toEqual({ ok: false, error: 'OpenShock server error (HTTP 503)' });

    const stopRes = await driver.stop();
    expect(stopRes).toEqual({ ok: true });
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]).toEqual({
      method: 'POST',
      url: 'https://api.openshock.app/2/shockers/control',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'open-shock-token': 'os-secret-token-xyz-123456',
        'user-agent': DEFAULT_OPENSHOCK_USER_AGENT,
      },
      body: {
        shocks: [
          {
            id: SHOCKER_ID,
            type: 'Stop',
            intensity: 0,
            duration: 300,
            exclusive: true,
          },
        ],
        customName: 'ConCurrent',
      },
      rawBody: JSON.stringify({
        shocks: [
          {
            id: SHOCKER_ID,
            type: 'Stop',
            intensity: 0,
            duration: 300,
            exclusive: true,
          },
        ],
        customName: 'ConCurrent',
      }),
    });
  });

  it('checks status() via GET /1/shockers/{id} then GET /2/devices/{deviceId}/lcg', async () => {
    const server = createFakeServer((req) => {
      if (req.url === `https://api.openshock.app/1/shockers/${SHOCKER_ID}`) {
        return jsonResponse({
          message: '',
          data: {
            id: SHOCKER_ID,
            device: DEVICE_ID,
            name: 'Collar',
            isPaused: false,
          },
        });
      }
      if (req.url === `https://api.openshock.app/2/devices/${DEVICE_ID}/lcg`) {
        return jsonResponse({
          host: 'de1-gateway.openshock.app',
          port: 443,
          pathPrefix: '',
          country: 'DE',
        });
      }
      return textResponse('unexpected', 500);
    });

    const driver = new OpenShockDriver(BASE_CONFIG, { fetch: server.fetch });
    const status = await driver.status();

    expect(status).toEqual({ online: true });
    expect(server.requests).toEqual([
      {
        method: 'GET',
        url: `https://api.openshock.app/1/shockers/${SHOCKER_ID}`,
        headers: {
          accept: 'application/json',
          'open-shock-token': 'os-secret-token-xyz-123456',
          'user-agent': DEFAULT_OPENSHOCK_USER_AGENT,
        },
        body: null,
        rawBody: null,
      },
      {
        method: 'GET',
        url: `https://api.openshock.app/2/devices/${DEVICE_ID}/lcg`,
        headers: {
          accept: 'application/json',
          'open-shock-token': 'os-secret-token-xyz-123456',
          'user-agent': DEFAULT_OPENSHOCK_USER_AGENT,
        },
        body: null,
        rawBody: null,
      },
    ]);

    const offlineServer = createFakeServer((req) => {
      if (req.url.endsWith(`/1/shockers/${SHOCKER_ID}`)) {
        return jsonResponse({ message: '', data: { id: SHOCKER_ID, device: DEVICE_ID } });
      }
      return jsonResponse({ type: 'Device.NotOnline', title: 'Hub is not online' }, 404);
    });
    const offlineDriver = new OpenShockDriver(BASE_CONFIG, { fetch: offlineServer.fetch });
    expect(await offlineDriver.status()).toEqual({ online: false });
  });
});
