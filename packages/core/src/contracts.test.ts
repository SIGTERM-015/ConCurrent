import { expect, it } from 'vitest';
import { AccountSchema, CableAnswerSchema, CableOrderSchema, ConnectionInputSchema, DeviceKeyInputSchema, DeviceLinkSchema, grantOn, InvitationSchema, LiveFrameSchema, radioFrom, radioId, WornChangeSchema } from './index.ts';

it('asks for account credentials only, never for a shocker, nor for a server of PiShock', () => {
  const account = { kind: 'pishock', username: 'ada', apiKey: 'k' };
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account }).success).toBe(true);
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account: { ...account, shareCode: 'X' } }).success).toBe(false);
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account: { ...account, server: 'https://x.example' } }).success).toBe(false);
});

it.each([
  ['shocker:1001', true],
  ['share:AB12-CD34', true],
  ['11111111-2222-4333-8444-555555555555', true],
  ['1001', false],
  ['share:../Account', false],
  ['radio:caixianlin:2244', true],
  ['radio:petrainer998dr:0', true],
  ['radio:caixianlin:65536', false],
  ['radio:caixianlin:', false],
  // A hub does not take this one from its server.
  ['radio:d80:12', false],
])('remote id %s is valid: %s', (remoteId, valid) => {
  expect(DeviceLinkSchema.safeParse({ connectionId: 'c', remoteId }).success).toBe(valid);
});

it('a shocker of a hub of this server is named by how it is called by radio', () => {
  expect(radioId({ shocker: 2244, model: 'caixianlin' })).toBe('radio:caixianlin:2244');
  expect(radioFrom('radio:caixianlin:2244')).toEqual({ shocker: 2244, model: 'caixianlin' });
  expect(radioFrom('shocker:1001')).toBeNull();
});

it('tells state frames and errors apart', () => {
  const state = { type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: false, busy: false, warning: false, way: null };
  expect(LiveFrameSchema.parse(state)).toEqual(state);
  expect(LiveFrameSchema.parse({ type: 'error', error: 'send_failed', detail: 'PiShock is paused' })).toMatchObject({ error: 'send_failed' });
});

it('a key sends a shot, or is for a notification or for a cable', () => {
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 500 };
  expect(DeviceKeyInputSchema.safeParse({ name: 'Pixel', cable: { shocker: 420 } }).success).toBe(true);
  expect(DeviceKeyInputSchema.safeParse({ name: 'Pixel', cable: { shocker: 420 }, shot }).success).toBe(false);
});

it('a no from a cable may say that it was late, and nothing else says why', () => {
  const taken = (answer: unknown) => CableAnswerSchema.safeParse(answer).success;
  expect([{ n: 1, ok: true }, { n: 1, ok: false }, { n: 1, ok: false, why: 'late' }].map(taken)).toEqual([true, true, true]);
  expect([{ n: 1, ok: true, why: 'late' }, { n: 1, ok: false, why: 'stop' }, { n: 1 }].map(taken)).toEqual([false, false, false]);
});

it('no pulse on a cable lasts longer than a second', () => {
  const pulse = { type: 'pulse', n: 1, mode: 'shock', intensity: 20, ms: 1000, at: 1 };
  expect(CableOrderSchema.safeParse(pulse).success).toBe(true);
  expect(CableOrderSchema.safeParse({ ...pulse, ms: 1001 }).success).toBe(false);
});

it.each([
  ['https://shock.example', 'https://shock.example'],
  ['https://SHOCK.example:8443/some/path?x=1#y', 'https://shock.example:8443'],
  ['https://me:secret@shock.example', 'https://shock.example'],
  ['http://shock.example', null],
  ['https://192.168.1.10', null],
  ['https://2130706433', null],
  ['https://[::1]', null],
  ['https://localhost', null],
  ['https://nas.local', null],
  ['https://db.internal', null],
  ['https://shock.example.', null],
  ['shock.example', null],
])('the OpenShock server %s is kept as %s', (server, kept) => {
  const account = AccountSchema.safeParse({ kind: 'openshock', apiToken: 'token', server });
  expect(account.data).toEqual(kept === null ? undefined : { kind: 'openshock', apiToken: 'token', server: kept });
});

it('an account of OpenShock that was stored without a server has none', () => {
  expect(AccountSchema.parse({ kind: 'openshock', apiToken: 'token' })).toEqual({ kind: 'openshock', apiToken: 'token' });
});

const low = { view: true, vibrate: true, sound: false, shock: false, maxIntensity: 20, maxDuration: 10, cooldown: 0, games: false, webhooks: false };
it('on each of its devices an invitation allows what it says for that one, or else the general permission', () => {
  const high = { ...low, maxIntensity: 80 };
  const invitation = InvitationSchema.parse({ kind: 'guest', grant: low, devices: ['a', 'b'], own: { b: high } });
  expect([grantOn(invitation, 'a'), grantOn(invitation, 'b')]).toEqual([low, high]);
  // A name that every object has is not a device.
  expect(grantOn(invitation, 'constructor')).toEqual(low);
  expect(InvitationSchema.safeParse({ kind: 'guest', grant: low, devices: ['a'], own: { b: high } }).success).toBe(false);
});

it('several devices are put on or taken off, each of them one or the other', () => {
  expect(WornChangeSchema.parse({ on: ['a'] })).toEqual({ on: ['a'], off: [] });
  for (const bad of [{}, { on: [] }, { on: ['a'], off: ['a'] }]) expect(WornChangeSchema.safeParse(bad).success).toBe(false);
});
