import type { Grant } from '@concurrent/core';
import { describe, expect, it } from 'vitest';
import type { Device } from '../api/client';
import { ruleOf } from '../ui/warn';
import { allowsMore, devicesText, NO_ACCESS, samePermission } from './Permissions';
import { offers, summary } from './summary';

const grant = (change: Partial<Grant> = {}): Grant => ({ ...NO_ACCESS, vibrate: true, maxIntensity: 40, ...change });

describe('allowsMore', () => {
  it.each<[string, Partial<Grant>, Partial<Grant>]>([
    ['a higher level', { maxIntensity: 41 }, {}],
    ['another mode', { shock: true }, {}],
    ['a longer time', { maxDuration: 11 }, {}],
    ['no limit of time', { maxDuration: null }, {}],
    ['a shorter wait', { cooldown: 5 }, { cooldown: 10 }],
    ['games', { games: true }, {}],
    ['no end', {}, { expiresAt: '2030-01-01T00:00:00.000Z' }],
    ['a later end', { expiresAt: '2031-01-01T00:00:00.000Z' }, { expiresAt: '2030-01-01T00:00:00.000Z' }],
    ['any time instead of a schedule', {}, { schedule: [{ day: 1, start: '10:00', end: '11:00' }] }],
    ['no vibration before a shock', { shock: true }, { shock: true, warn: 0 }],
    ['a rarer vibration before a shock', { shock: true, warn: 600 }, { shock: true, warn: 60 }],
    ['one mode more and a lower level', { sound: true, maxIntensity: 10 }, {}],
  ])('%s', (_, next, now) => expect(allowsMore(grant(next), grant(now))).toBe(true));

  it.each<[string, Partial<Grant>, Partial<Grant>]>([
    ['the same', {}, {}],
    ['a lower level', { maxIntensity: 39 }, {}],
    ['a mode less', { vibrate: false }, {}],
    ['a schedule instead of any time', { schedule: [{ day: 1, start: '10:00', end: '11:00' }] }, {}],
    ['a more frequent vibration before a shock', { shock: true, warn: 0 }, { shock: true, warn: 60 }],
    ['a longer time with nothing to send', { vibrate: false, maxDuration: null }, {}],
  ])('not %s', (_, next, now) => expect(allowsMore(grant(next), grant(now))).toBe(false));

  it('counts being let on again', () => expect(allowsMore(grant(), grant({ paused: true }))).toBe(true));
});

it('starts with nothing that can be sent', () => {
  expect(summary({ grant: NO_ACCESS })).toMatch(/^(Solo mirar|View only)$/);
});

it('knows the same permission in another order and with what is not there', () => {
  const { view, ...rest } = grant();
  expect(samePermission(grant({ warn: undefined }), { ...rest, view })).toBe(true);
  expect(samePermission(grant(), grant({ warn: 0 }))).toBe(false);
  expect(samePermission(null, grant())).toBe(false);
});

it('says that a vibration is required only when every device asks for it, and then the rarest', () => {
  const on = (warn: number | null) => ({ name: 'Collar', warn, ownWarn: true });
  expect(ruleOf([on(60), on(600)])?.every).toBe(600);
  expect(ruleOf([on(60), on(null)])).toBe(null);
  expect(ruleOf([])).toBe(null);
});

it('says where the owner asked for it: one device, or all of them', () => {
  const [follows, own] = [{ name: 'Collar', warn: 60, ownWarn: false }, { name: 'Band', warn: 0, ownWarn: true }];
  expect(ruleOf([follows])?.from).toMatch(/^(Como en tus aparatos|As on your devices)$/);
  expect(ruleOf([own])?.from).toMatch(/^(Como en|As on) Band$/);
  expect(ruleOf([follows, own])?.from).toMatch(/^(Como en tus aparatos|As on your devices)$/);
});

it('names some devices and says when they are all', () => {
  const all = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ id: name, name }) as Device);
  expect(devicesText(all, all)).toMatch(/^(Todos|All)$/);
  expect(devicesText(all.slice(0, 1), all.slice(0, 1))).toBe('A');
  expect(devicesText(all.slice(0, 4), all)).toMatch(/^A, B (y|and) 2 (más|more)$/);
});

it('offers each permission with its own devices, also when two have the same name', () => {
  const lines = offers({ devices: ['Collar', 'Collar', 'Band'], grant: grant(), own: [{ device: 'Collar', grant: grant({ maxIntensity: 90 }) }] });
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^Collar (y|and) Band\. .*40/);
  expect(lines[1]).toMatch(/^Collar\. .*90/);
});
