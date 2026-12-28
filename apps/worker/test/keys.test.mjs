import { afterAll, beforeAll, expect, it } from 'vitest';
import { origin, startWorker, token } from './worker.mjs';

const owner = token('owner');
const member = token('member');
const otherMember = token('other-member');

const grant = {
  view: true,
  vibrate: true,
  sound: false,
  shock: false,
  maxIntensity: 25,
  maxDuration: 10,
  cooldown: 0,
  games: false,
  webhooks: false,
};

let w, mf, db, call, json, fixture;
beforeAll(async () => {
  w = await startWorker();
  ({ mf, db, call, json, fixture } = w);
});
afterAll(() => w?.dispose());

it('serves Digital Asset Links only when ANDROID_CERT_SHA256 is set', async () => {
  const empty = await mf.dispatchFetch(origin + '/.well-known/assetlinks.json');
  expect(empty.status).toBe(404);

  const fp1 = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  const fp2 = '11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF:11:22:33:44:55:66:77:88:99:00:AA:BB:CC:DD:EE:FF';
  const configured = await startWorker({ ANDROID_CERT_SHA256: ` ${fp1} , , ${fp2} ` });
  try {
    const res = await configured.mf.dispatchFetch(origin + '/.well-known/assetlinks.json');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      ['app.concurrent.android', 'app.concurrent.android.nightly'].map((package_name) => ({
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name, sha256_cert_fingerprints: [fp1, fp2] },
      })),
    );
  } finally {
    await configured.dispose();
  }
});

it('creates, lists, and revokes per-device keys with proper visibility and hash-only storage', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  await json(f.space + '/members', owner, 'POST', { userId: 'other-member' }, 201);
  await json(f.device + '/grants/other-member', owner, 'PUT', grant);

  // Guests cannot create or list keys.
  const guestInv = await json(
    f.space + '/invitations',
    owner,
    'POST',
    { kind: 'guest', devices: [f.id], grant: { ...grant, expiresAt: new Date(Date.now() + 60_000).toISOString() } },
    201,
  );
  expect((await call(f.device + '/keys', 'cg_' + guestInv.id, 'POST', { name: 'Guest widget' })).status).toBe(403);
  expect((await call(f.device + '/keys', 'cg_' + guestInv.id, 'GET')).status).toBe(403);

  const shot = { mode: 'vibrate', intensity: 20, durationMs: 1000 };
  const ownerKey = await json(f.device + '/keys', owner, 'POST', { name: 'Owner phone' }, 201);
  const memberKey = await json(f.device + '/keys', member, 'POST', { name: 'Member phone', shot }, 201);
  const otherKey = await json(f.device + '/keys', otherMember, 'POST', { name: 'Other phone' }, 201);

  expect(ownerKey.shot).toBeNull();
  expect(memberKey.shot).toEqual(shot);
  expect(ownerKey.secret).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);
  expect(memberKey.secret).toMatch(/^ck_[A-Za-z0-9_-]{43}$/);

  // Only the hash is persisted in D1, never the plaintext secret.
  const stored = await db.prepare('SELECT secretHash FROM device_keys WHERE id=?').bind(memberKey.id).first('secretHash');
  expect(stored).toMatch(/^[0-9a-f]{64}$/);
  expect(stored).not.toBe(memberKey.secret);

  // Member lists only their own keys; owner lists everybody's. Never includes secret.
  const memberList = await json(f.device + '/keys', member);
  expect(memberList).toEqual([
    { id: memberKey.id, deviceId: f.id, userId: 'member', name: 'Member phone', shot, notice: false, cable: false, createdAt: memberKey.createdAt },
  ]);
  expect(memberList[0].secret).toBeUndefined();

  const ownerList = await json(f.device + '/keys', owner);
  expect(ownerList.map((k) => k.id).sort()).toEqual([ownerKey.id, memberKey.id, otherKey.id].sort());
  expect(ownerList.every((k) => k.secret === undefined)).toBe(true);

  // Another member cannot delete someone else's key; creator and owner can.
  expect((await call(f.device + '/keys/' + memberKey.id, otherMember, 'DELETE')).status).toBe(404);
  expect((await call(f.device + '/keys/' + memberKey.id, member, 'DELETE')).status).toBe(204);
  expect((await call(f.device + '/keys/' + otherKey.id, owner, 'DELETE')).status).toBe(204);

  // Revoked keys stop working immediately.
  expect((await call(f.device + '/state', memberKey.secret)).status).toBe(401);
  expect((await call(f.device + '/stop', memberKey.secret, 'POST')).status).toBe(401);
  expect((await call(f.device + '/commands', memberKey.secret, 'POST', shot)).status).toBe(401);
  expect((await call(f.device + '/state', otherKey.secret)).status).toBe(401);
});

it('lets a stop-only key read state and stop only its own device, and refuses every other OpenAPI route', async () => {
  const f = await fixture();
  const other = await fixture();
  const spaceId = f.space.split('/').pop();
  const key = await json(f.device + '/keys', owner, 'POST', { name: 'Home widget' }, 201);

  await json(f.device + '/commands', owner, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 15_000 });
  const active = await json(f.device + '/state', key.secret);
  expect(active).toMatchObject({
    type: 'state',
    simulated: true,
    mode: 'vibrate',
    requestedLevel: 20,
    acknowledgedLevel: 20,
    stopUnconfirmed: false,
  });

  const stopped = await json(f.device + '/stop', key.secret, 'POST');
  expect(stopped).toMatchObject({
    type: 'state',
    mode: null,
    requestedLevel: 0,
    acknowledgedLevel: 0,
    stopUnconfirmed: false,
  });

  // Cannot read, stop, or send to a different device.
  expect((await call(other.device + '/state', key.secret)).status).toBe(403);
  expect((await call(other.device + '/stop', key.secret, 'POST')).status).toBe(403);
  expect((await call(other.device + '/commands', key.secret, 'POST', { mode: 'vibrate', intensity: 10, durationMs: 1000 })).status).toBe(403);

  // Cannot open the live WebSocket via header or subprotocol.
  for (const headers of [
    { Upgrade: 'websocket', Authorization: 'Bearer ' + key.secret },
    { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': 'concurrent.v1, bearer.' + key.secret },
  ]) {
    const wsRes = await mf.dispatchFetch(origin + '/api/v1' + f.device + '/live', { headers });
    expect(wsRes.status).toBe(403);
  }

  // Cannot use MCP with a device key.
  const mcpRes = await mf.dispatchFetch(origin + '/mcp', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key.secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  expect(mcpRes.status).toBe(401);

  // Iterate over every /api/v1 route in the OpenAPI document: only GET /state and POST /stop succeed for a stop-only key.
  const doc = await (await mf.dispatchFetch(origin + '/openapi.json')).json();
  const sampleValues = {
    spaceId,
    deviceId: f.id,
    userId: 'member',
    invitationId: 'inv-1',
    connectionId: 'conn-1',
    webhookId: 'wh-1',
    keyId: key.id,
  };
  let checked = 0;
  for (const [template, operations] of Object.entries(doc.paths)) {
    if (!template.startsWith('/api/v1/')) continue;
    const concrete = template.replace(/\{(\w+)\}/g, (_, name) => sampleValues[name] ?? 'x');
    for (const method of Object.keys(operations)) {
      // Public, so no key is asked for.
      if (!operations[method].security) continue;
      // It would be the end of this key. It has a test of its own.
      if (template.endsWith('/keys/self')) continue;
      const upper = method.toUpperCase();
      const isAllowed =
        (upper === 'GET' && template === '/api/v1/devices/{deviceId}/state') ||
        (upper === 'POST' && template === '/api/v1/devices/{deviceId}/stop');
      const res = await mf.dispatchFetch(origin + concrete, {
        method: upper,
        headers: {
          Authorization: 'Bearer ' + key.secret,
          ...(upper === 'POST' || upper === 'PUT' || upper === 'PATCH' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: upper === 'POST' || upper === 'PUT' || upper === 'PATCH' ? '{}' : undefined,
      });
      checked++;
      if (isAllowed) {
        expect(res.status, `${upper} ${template}`).toBe(200);
      } else {
        expect(res.status, `${upper} ${template} should be refused for a stop-only key`).toBe(403);
      }
    }
  }
  expect(checked).toBeGreaterThan(25);
});

it('lets a key with a fixed shot send only that shot, enforces current grant/cooldown/schedule, and audits the key', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, maxIntensity: 25, maxDuration: 5 });

  // Creating a key with a shot the creator may not send is refused.
  expect(
    await json(
      f.device + '/keys',
      member,
      'POST',
      { name: 'Too strong', shot: { mode: 'vibrate', intensity: 40, durationMs: 1000 } },
      403,
    ),
  ).toEqual({ error: 'intensity_exceeded' });
  expect(
    await json(
      f.device + '/keys',
      member,
      'POST',
      { name: 'Too long', shot: { mode: 'vibrate', intensity: 20, durationMs: 6000 } },
      403,
    ),
  ).toEqual({ error: 'duration_exceeded' });
  expect(
    await json(
      f.device + '/keys',
      member,
      'POST',
      { name: 'Shock denied', shot: { mode: 'shock', intensity: 10, durationMs: 1000 } },
      403,
    ),
  ).toEqual({ error: 'mode_denied' });

  // Valid shot key creation succeeds.
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 1500 };
  const key = await json(f.device + '/keys', member, 'POST', { name: 'Vibe 20', shot }, 201);

  // Higher intensity, longer duration, or another mode is refused with 403.
  expect((await call(f.device + '/commands', key.secret, 'POST', { mode: 'vibrate', intensity: 21, durationMs: 1500 })).status).toBe(403);
  expect((await call(f.device + '/commands', key.secret, 'POST', { mode: 'vibrate', intensity: 20, durationMs: 1501 })).status).toBe(403);
  expect((await call(f.device + '/commands', key.secret, 'POST', { mode: 'sound', intensity: 20, durationMs: 1500 })).status).toBe(403);
  expect((await call(f.device + '/commands', key.secret, 'POST', { mode: 'shock', intensity: 10, durationMs: 1000 })).status).toBe(403);
  expect((await call(f.device + '/commands', key.secret, 'POST', { mode: 'vibrate', intensity: 0, durationMs: 1000 })).status).toBe(403);

  // Exact shot succeeds and logs device_key:<id> in the audit log.
  const sent = await json(f.device + '/commands', key.secret, 'POST', shot);
  expect(sent).toMatchObject({ mode: 'vibrate', requestedLevel: 20, acknowledgedLevel: 20 });

  await json(f.device + '/stop', key.secret, 'POST');

  // Reduced grant applies immediately: cap down to 12 clamps intensity, cooldown refuses, disabling mode refuses.
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, maxIntensity: 12, maxDuration: 5, cooldown: 0 });
  const clamped = await json(f.device + '/commands', key.secret, 'POST', shot);
  expect(clamped).toMatchObject({ requestedLevel: 12, acknowledgedLevel: 12 });
  await json(f.device + '/stop', key.secret, 'POST');
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, maxIntensity: 12, maxDuration: 5, cooldown: 30 });
  expect(await json(f.device + '/commands', key.secret, 'POST', shot, 403)).toEqual({ error: 'cooldown' });

  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, vibrate: false, cooldown: 0 });
  expect(await json(f.device + '/commands', key.secret, 'POST', shot, 403)).toEqual({ error: 'mode_denied' });

  // Outside-schedule refusal applies to the key as well.
  const outsideDay = (new Date().getUTCDay() + 2) % 7;
  await json(f.device + '/grants/member', owner, 'PUT', {
    ...grant,
    cooldown: 0,
    schedule: [{ day: outsideDay, start: '00:00', end: '01:00' }],
  });
  expect(await json(f.device + '/commands', key.secret, 'POST', shot, 403)).toEqual({ error: 'outside_schedule' });

  // Audit log records that the commands came from the device key and its creator.
  const audit = await db
    .prepare('SELECT actor, command, outcome FROM audit_log WHERE deviceId=? ORDER BY id')
    .bind(f.id)
    .all();
  expect(audit.results.every((r) => r.actor === 'device_key:' + key.id + ':member')).toBe(true);
  expect(audit.results.map((r) => r.outcome)).toEqual([
    'simulated',
    'stopped',
    'simulated',
    'stopped',
    'cooldown',
    'mode_denied',
    'outside_schedule',
  ]);

  // Revoking the key stops sends immediately.
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  expect((await call(f.device + '/keys/' + key.id, member, 'DELETE')).status).toBe(204);
  expect((await call(f.device + '/commands', key.secret, 'POST', shot)).status).toBe(401);
});

it('lets a key revoke itself and no other, also when its creator lost access', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  const make = (who, name) => json(f.device + '/keys', who, 'POST', { name }, 201);
  const [first, second, kept] = [await make(owner, 'Widget'), await make(member, 'Widget'), await make(owner, 'Other')];
  const names = async () => (await json(f.device + '/keys', owner)).map((k) => k.id).sort();

  expect((await call(f.device + '/keys/' + kept.id, first.secret, 'DELETE')).status).toBe(403);
  expect((await call(f.device + '/keys/self', owner, 'DELETE')).status).toBe(403);
  expect(await names()).toEqual([first.id, second.id, kept.id].sort());

  expect((await call(f.device + '/keys/self', first.secret, 'DELETE')).status).toBe(204);
  expect((await call(f.device + '/keys/self', first.secret, 'DELETE')).status).toBe(401);
  await json(f.device + '/grants/member', owner, 'DELETE', undefined, 204);
  expect((await call(f.device + '/keys/self', second.secret, 'DELETE')).status).toBe(204);
  expect(await names()).toEqual([kept.id]);
});

it('invalidates a key immediately when its creator loses access to the device', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  const key = await json(f.device + '/keys', member, 'POST', { name: 'Member widget' }, 201);

  expect((await call(f.device + '/state', key.secret)).status).toBe(200);
  expect((await call(f.device + '/stop', key.secret, 'POST')).status).toBe(200);

  // Removing view blocks reading state, while vibrate still permits stop.
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, view: false });
  expect((await call(f.device + '/state', key.secret)).status).toBe(403);
  expect((await call(f.device + '/stop', key.secret, 'POST')).status).toBe(200);

  // Removing all permissions blocks both state and stop.
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, view: false, vibrate: false });
  expect((await call(f.device + '/state', key.secret)).status).toBe(403);
  expect((await call(f.device + '/stop', key.secret, 'POST')).status).toBe(403);

  // Restoring grant makes it work again until grant is deleted.
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  expect((await call(f.device + '/state', key.secret)).status).toBe(200);

  await json(f.device + '/grants/member', owner, 'DELETE', undefined, 204);
  expect((await call(f.device + '/state', key.secret)).status).toBe(404);
  expect((await call(f.device + '/stop', key.secret, 'POST')).status).toBe(404);

  // Removing the member cascades and deletes their keys.
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  const key2 = await json(f.device + '/keys', member, 'POST', { name: 'Widget 2' }, 201);
  expect((await call(f.device + '/state', key2.secret)).status).toBe(200);
  await json(f.space + '/members/member', owner, 'DELETE', undefined, 204);
  expect((await call(f.device + '/state', key2.secret)).status).toBe(401);
  expect((await call(f.device + '/stop', key2.secret, 'POST')).status).toBe(401);
});

it('sends the shot of a key, or stops, with one POST to its address and nothing else', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 1500 };
  const send = await json(f.device + '/keys', member, 'POST', { name: 'iPhone', shot }, 201);
  const stop = await json(f.device + '/keys', member, 'POST', { name: 'iPhone stop' }, 201);
  const press = async (secret, method = 'POST') => {
    const response = await mf.dispatchFetch(origin + '/b/' + secret, { method });
    return [response.status, await response.json()];
  };
  expect(await press(send.secret, 'GET')).toEqual([405, { error: 'post_required' }]);
  expect(await json(f.device + '/state', member)).toMatchObject({ requestedLevel: 0 });
  expect(await press(send.secret)).toEqual([200, expect.objectContaining({ mode: 'vibrate', requestedLevel: 20 })]);
  expect(await press(stop.secret)).toEqual([200, expect.objectContaining({ mode: null, requestedLevel: 0 })]);
  await json(f.device, owner, 'PATCH', { paused: true });
  expect(await press(send.secret)).toEqual([403, { error: 'paused' }]);
  await json(f.device, owner, 'PATCH', { paused: false });
  expect((await call(f.device + '/keys/' + send.id, member, 'DELETE')).status).toBe(204);
  expect(await press(send.secret)).toEqual([401, { error: 'unauthorized' }]);
  expect((await press('ck_' + 'x'.repeat(43)))[0]).toBe(401);
});

it('a widget key sends any of its modes, up to its level, and only what its creator may send', async () => {
  const f = await fixture();
  await json(f.space + '/members', owner, 'POST', { userId: 'member' }, 201);
  await json(f.device + '/grants/member', owner, 'PUT', { ...grant, sound: true });
  const shot = { mode: 'vibrate', intensity: 25, durationMs: 1000 };
  await json(f.device + '/keys', member, 'POST', { name: 'Widget', shot: { ...shot, otherModes: ['shock'] } }, 403);
  const key = await json(f.device + '/keys', member, 'POST', { name: 'Widget', shot: { ...shot, otherModes: ['sound'] } }, 201);
  const send = (change, status) => json(f.device + '/commands', key.secret, 'POST', { ...shot, ...change }, status);
  expect(await send({ mode: 'sound', intensity: 10 })).toMatchObject({ mode: 'sound', requestedLevel: 10, busy: false });
  expect(await send({ mode: 'shock' }, 403)).toEqual({ error: 'shot_mismatch' });
  expect(await send({ intensity: 26 }, 403)).toEqual({ error: 'shot_mismatch' });
  await json(f.device + '/grants/member', owner, 'PUT', grant);
  expect(await send({ mode: 'sound' }, 403)).toEqual({ error: 'mode_denied' });
});
