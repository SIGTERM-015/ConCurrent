import { beforeAll, expect, it } from 'vitest';
import { cableKey } from './cable.mjs';
import { grant, setup, token } from './faults.mjs';

// What the owner reads of a whole space: its people, and its links and keys.
const owner = token('owner');
const full = { view: true, vibrate: true, sound: true, shock: true, maxIntensity: 100, maxDuration: null, cooldown: 0, games: true, webhooks: true };
const rules = [{ when: [], command: { mode: 'vibrate', intensity: 5, durationMs: 100 } }];
const b = setup();
let w, json, call;
beforeAll(() => void ({ w, json, call } = b));
const { another } = b;
const invite = (f, kind, devices, more = {}) => json(f.space + '/invitations', owner, 'POST', { kind, grant, devices, ...more }, 201);

it('lists everyone with what they may do on each device, and what the owner chose there', async () => {
  const f = await w.fixture();
  const g = await another(f);
  await w.join(f, 'vera', grant);
  await json(g.device + '/grants/vera', owner, 'PUT', { ...grant, maxIntensity: 60 });
  await json(f.space + '/members', owner, 'POST', { userId: 'leo', name: 'Leo' }, 201);
  await json(g.device + '/told/vera', owner, 'PUT', undefined, 204);
  const hook = await json(g.device + '/webhooks', owner, 'POST', { name: 'Stream', rules }, 201);
  const people = await json(f.space + '/people');
  const nobody = { told: false, takes: null };
  const [first, second] = [f, g].sort((a, b) => (a.id < b.id ? -1 : 1));
  const by = (id) => people.find((p) => p.userId === id);
  expect(people.map((p) => p.userId)).toEqual(['leo', 'owner', 'vera', 'webhook:' + hook.id]);
  expect(by('owner')).toEqual({ userId: 'owner', name: null, kind: 'owner', reachable: false, grant: full, devices: [first, second].map(({ id }) => ({ deviceId: id, grant: full, own: false, ...nobody })) });
  expect(by('leo')).toEqual({ userId: 'leo', name: 'Leo', kind: 'member', reachable: false, grant: null, devices: [] });
  expect(by('vera').devices.find((d) => d.deviceId === f.id)).toEqual({ deviceId: f.id, grant, own: true, ...nobody });
  expect(by('vera').devices.find((d) => d.deviceId === g.id)).toEqual({ deviceId: g.id, grant: { ...grant, maxIntensity: 60 }, own: true, told: true, takes: null });
  expect(by('webhook:' + hook.id)).toMatchObject({ name: 'Stream', kind: 'webhook', grant: null, devices: [{ deviceId: g.id, own: true, grant: { view: true, vibrate: false, maxIntensity: 0 } }] });
});

it('gives neither list to a member, a guest, a key or a stranger, and lists nothing of another space', async () => {
  const f = await w.fixture();
  const other = await w.fixture();
  const vera = await w.join(f, 'vera', full);
  const guest = await invite(f, 'guest', [f.id]);
  const key = await invite(f, 'key', [f.id]);
  const { secret } = await cableKey(w, f);
  await invite(other, 'guest', [other.id]);
  for (const path of [f.space + '/people', f.space + '/invitations']) {
    for (const who of [vera, 'cg_' + guest.code, 'cc_sk_' + key.code, token('stranger')]) expect((await call(path, who)).status, path).toBe(404);
    expect((await call(path, secret)).status).toBe(403);
  }
  expect((await json(f.space + '/people')).map((p) => p.userId)).toEqual(['owner', 'vera']);
  expect((await json(f.space + '/invitations')).map((i) => i.id)).toEqual([key.id, guest.id]);
  expect(await json((await w.fixture()).space + '/invitations')).toEqual([]);
});

it('lists the links that can still be used once each, newest first, with only the devices that exist', async () => {
  const f = await w.fixture();
  const g = await another(f);
  const h = await another(f, 'Third');
  const soon = new Date(Date.now() + 60_000).toISOString();
  const both = await invite(f, 'member', [f.id, g.id], { name: 'Vera' });
  const one = await invite(f, 'key', [g.id]);
  const partly = await invite(f, 'guest', [h.id, f.id], { own: { [h.id]: { ...grant, maxIntensity: 9 } } });
  const orphan = await invite(f, 'guest', [h.id]);
  const revoked = await invite(f, 'guest', [f.id]);
  const taken = await invite(f, 'member', [f.id]);
  await json('/invitations/' + taken.code + '/accept', token('leo'), 'POST');
  await json(f.space + '/invitations/' + revoked.id, owner, 'DELETE', undefined, 204);
  const store = (id, payload) => w.db.prepare('INSERT INTO invitations(id,spaceId,payload) VALUES (?,?,?)').bind(id, f.space.split('/').pop(), JSON.stringify(payload)).run();
  const past = { ...grant, expiresAt: '2020-01-01T00:00:00.000Z' };
  await store('ended-' + f.id, { kind: 'guest', devices: [f.id], grant: past });
  // One of its two devices has not ended.
  await store('half-' + f.id, { kind: 'guest', devices: [f.id, g.id], grant: past, own: { [g.id]: { ...grant, expiresAt: soon } } });
  expect(partly).toMatchObject({ devices: [h.id, f.id], own: { [h.id]: { ...grant, maxIntensity: 9 } } });
  await json(h.device, owner, 'DELETE', undefined, 204);
  const all = await json(f.space + '/invitations');
  expect(all).toEqual([
    { id: 'half-' + f.id, code: null, kind: 'guest', name: null, grant: past, devices: [f.id, g.id], own: { [g.id]: { ...grant, expiresAt: soon } } },
    { ...partly, devices: [f.id], own: {} },
    one,
    { id: both.id, code: both.code, kind: 'member', name: 'Vera', grant, devices: [f.id, g.id], own: {} },
  ]);
  expect(all.some(({ id }) => id === orphan.id)).toBe(false);
});
