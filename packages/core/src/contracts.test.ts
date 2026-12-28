import { expect, it } from 'vitest';
import { CableOrderSchema, ConnectionInputSchema, DeviceKeyInputSchema, DeviceLinkSchema, LiveFrameSchema } from './index.ts';

it('asks for account credentials only, never for a shocker or a server address', () => {
  const account = { kind: 'pishock', username: 'ada', apiKey: 'k' };
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account }).success).toBe(true);
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account: { ...account, shareCode: 'X' } }).success).toBe(false);
  expect(ConnectionInputSchema.safeParse({ label: 'Casa', account: { ...account, baseUrl: 'https://x.test' } }).success).toBe(false);
});

it.each([
  ['shocker:1001', true],
  ['share:AB12-CD34', true],
  ['11111111-2222-4333-8444-555555555555', true],
  ['1001', false],
  ['share:../Account', false],
])('remote id %s is valid: %s', (remoteId, valid) => {
  expect(DeviceLinkSchema.safeParse({ connectionId: 'c', remoteId }).success).toBe(valid);
});

it('tells state frames and errors apart', () => {
  const state = { type: 'state', simulated: false, mode: null, requestedLevel: 0, acknowledgedLevel: 0, lastAckAt: null, stopUnconfirmed: false, busy: false, warning: false };
  expect(LiveFrameSchema.parse(state)).toEqual(state);
  expect(LiveFrameSchema.parse({ type: 'error', error: 'send_failed', detail: 'PiShock is paused' })).toMatchObject({ error: 'send_failed' });
});

it('a key sends a shot, or is for a notification or for a cable', () => {
  const shot = { mode: 'vibrate', intensity: 20, durationMs: 500 };
  expect(DeviceKeyInputSchema.safeParse({ name: 'Pixel', cable: { shocker: 420 } }).success).toBe(true);
  expect(DeviceKeyInputSchema.safeParse({ name: 'Pixel', cable: { shocker: 420 }, shot }).success).toBe(false);
});

it('no pulse on a cable lasts longer than a second', () => {
  const pulse = { type: 'pulse', n: 1, mode: 'shock', intensity: 20, ms: 1000, at: 1 };
  expect(CableOrderSchema.safeParse(pulse).success).toBe(true);
  expect(CableOrderSchema.safeParse({ ...pulse, ms: 1001 }).success).toBe(false);
});
