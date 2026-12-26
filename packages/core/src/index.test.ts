import { describe, expect, it } from 'vitest';
import { checkCommand, effectiveLevel, invitationCode, levelWord, type Grant } from './index';

const grant: Grant = {
  view: true,
  vibrate: true,
  sound: false,
  shock: false,
  games: false,
  webhooks: false,
  maxIntensity: 23,
  maxDuration: 0.75,
  cooldown: 2,
};
const cmd = { mode: 'vibrate', intensity: 80, durationMs: 1800 } as const;
const t = Date.parse('2026-12-13T23:00:00Z');
describe('device permissions', () => {
  it('clamps both caps and permits the exact cooldown boundary', () => {
    expect(checkCommand(grant, cmd, t, t - 2000)).toEqual({
      allowed: true,
      clamped: { mode: 'vibrate', intensity: 23, durationMs: 750 },
    });
    expect(checkCommand(grant, cmd, t, t - 1999)).toEqual({ allowed: false, reason: 'cooldown' });
  });
  it('rejects commands at expiry', () => {
    expect(checkCommand({ ...grant, expiresAt: '2026-12-13T23:00:00Z' }, cmd, t, null)).toEqual({
      allowed: false,
      reason: 'expired',
    });
  });
  it('checks modes and stops despite expiry, schedule and cooldown', () => {
    expect(checkCommand(grant, { ...cmd, mode: 'shock' }, t, null, true)).toEqual({
      allowed: true,
      clamped: { ...cmd, mode: 'shock' },
    });
    for (const mode of ['sound', 'shock'] as const)
      expect(checkCommand(grant, { ...cmd, mode }, t, null)).toEqual({
        allowed: false,
        reason: 'mode_denied',
      });
    const inactive = { ...grant, expiresAt: '2026-01-01T00:00:00Z', schedule: [] };
    expect(checkCommand(inactive, { mode: 'stop' }, t, t)).toEqual({
      allowed: true,
      clamped: { mode: 'stop' },
    });
    expect(checkCommand({ ...inactive, view: false }, { mode: 'stop' }, t, t, true)).toEqual({
      allowed: true,
      clamped: { mode: 'stop' },
    });
  });
  it('evaluates UTC weekly windows including overnight and exclusive end', () => {
    const scheduled = { ...grant, schedule: [{ day: 0, start: '22:30', end: '01:00' }] };
    for (const [iso, allowed] of [
      ['2026-12-13T22:29Z', false],
      ['2026-12-13T22:30Z', true],
      ['2026-12-14T00:59Z', true],
      ['2026-12-14T01:00Z', false],
    ] as const)
      expect(checkCommand(scheduled, cmd, Date.parse(iso), null).allowed).toBe(allowed);
    expect(
      checkCommand({ ...grant, schedule: [{ day: 0, start: '12:00', end: '13:00' }] }, cmd, t, null),
    ).toEqual({ allowed: false, reason: 'outside_schedule' });
  });
});
it('drops stale or missing heartbeats to zero', () => {
  expect(effectiveLevel({ requestedLevel: 23, lastHeartbeatAt: 100 }, 1599)).toBe(23);
  expect(effectiveLevel({ requestedLevel: 23, lastHeartbeatAt: 100 }, 1600)).toBe(0);
  expect(effectiveLevel({ requestedLevel: 23, lastHeartbeatAt: null }, 100)).toBe(0);
});
it('labels levels relative to the cap', () => {
  expect([0, 5, 10, 15, 20, 90].map((n) => levelWord(n, 20))).toEqual([
    'calma',
    'leve',
    'suave',
    'firme',
    'intenso',
    'intenso',
  ]);
  expect(levelWord(30, 0)).toBe('calma');
});

describe('invitationCode', () => {
  it('reads a code however it was typed, and nothing else', () => {
    for (const typed of ['K7QF-2M0P-91BC', ' k7qf 2mop 9ibc ', 'k7qf2m0p9lbc']) expect(invitationCode(typed)).toBe('K7QF-2M0P-91BC');
    for (const typed of ['', 'K7QF-2M0P-91B', 'K7QF-2M0P-91BCD', 'U7QF-2M0P-91BC', 'K7QF_2M0P_91BC']) expect(invitationCode(typed)).toBe(null);
  });
});
