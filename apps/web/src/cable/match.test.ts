import type { DeviceView } from '@concurrent/core';
import { describe, expect, it } from 'vitest';
import { freeName, planFor, type Mine, type Radios } from './match';

const wifi: DeviceView['ways'] = [{ way: 'wifi', online: null }];
const pishock = (id: string, shocker: number | null, ways = wifi): Mine => ({ id, name: id, kind: 'pishock', shocker, ways });
const openshock = (id: string, shocker: number | null = null): Mine => ({ id, name: id, kind: 'openshock', shocker, ways: wifi });
const next = (...shockers: number[]) => ({ firmware: 'pishock', name: 'Next', shockers }) as const;
const open = { firmware: 'openshock', name: 'Next' } as const;
const none: Radios = {};

describe('a hub with PiShock, which says its shockers', () => {
  it('goes together with the device that has the same number, and nobody is asked', () => {
    expect(planFor(next(420), [pishock('collar', 420), pishock('cuff', 999)], none, [])).toEqual({ sure: [{ device: 'collar', shocker: 420 }], here: [], flashed: [], ask: [] });
  });

  it('makes a device of each one that is none yet', () => {
    expect(planFor(next(420, 421), [], none, []).ask).toEqual([{ shocker: 420, maybe: [] }, { shocker: 421, maybe: [] }]);
  });

  it('asks about a device whose number nobody knows, and never offers one that has another number', () => {
    const plan = planFor(next(420), [pishock('cuff', null), pishock('collar', 999)], none, []);
    expect(plan).toMatchObject({ sure: [], ask: [{ shocker: 420, maybe: ['cuff'] }] });
  });

  it('does not guess between two devices with the same number', () => {
    expect(planFor(next(420), [pishock('a', 420), pishock('b', 420)], none, [])).toMatchObject({ sure: [], ask: [{ shocker: 420, maybe: ['a', 'b'] }] });
  });

  it('knows a device by the key that this browser has for it, unless its number is another one now', () => {
    const known = [{ device: 'collar', shocker: 420 }];
    expect(planFor(next(420, 421), [pishock('collar', null)], none, known)).toEqual({ sure: [], here: known, flashed: [], ask: [{ shocker: 421, maybe: [] }] });
    expect(planFor(next(420, 421), [pishock('collar', 421)], none, known)).toMatchObject({ sure: [{ device: 'collar', shocker: 421 }], here: [], ask: [{ shocker: 420, maybe: [] }] });
  });

  it('does not count the key for a shocker that is in another hub', () => {
    const known = [{ device: 'cuff', shocker: 999 }];
    expect(planFor(next(420), [pishock('cuff', 999)], none, known)).toEqual({ sure: [], here: [], flashed: [], ask: [{ shocker: 420, maybe: [] }] });
    expect(planFor(next(420), [pishock('cuff', 999)], none, known, 'cuff')).toEqual({ sure: [], here: [], flashed: [], ask: [], lacks: 999 });
  });

  it('offers the OpenShock with the same number, because the hub may have changed its firmware', () => {
    const radios: Radios = { collar: { shocker: 420, model: 'caixianlin' } };
    expect(planFor(next(420), [openshock('collar')], radios, [])).toMatchObject({ sure: [], flashed: [{ device: 'collar', shocker: 420 }], ask: [{ shocker: 420, maybe: [] }] });
    expect(planFor(next(421), [openshock('collar')], radios, []).flashed).toEqual([]);
  });

  it('is only about one device when it was opened from it', () => {
    const devices = [pishock('collar', 420), pishock('cuff', 421), pishock('nobody', null)];
    expect(planFor(next(420, 421), devices, none, [], 'collar')).toEqual({ sure: [{ device: 'collar', shocker: 420 }], here: [], flashed: [], ask: [] });
    expect(planFor(next(421, 422), devices, none, [], 'collar')).toEqual({ sure: [], here: [], flashed: [], ask: [], lacks: 420 });
    // It may have had OpenShock, and nobody knows its number.
    expect(planFor(next(420, 422), [...devices, openshock('open')], none, [], 'open')).toMatchObject({ sure: [], flashed: [], ask: [{ shocker: 422, maybe: ['open'] }] });
    // Not the ones that are another device.
    expect(planFor(next(420, 421, 422, 423), devices, none, [], 'nobody')).toMatchObject({ sure: [], ask: [{ shocker: 422, maybe: ['nobody'] }, { shocker: 423, maybe: ['nobody'] }] });
  });
});

describe('a hub with OpenShock, which does not know its shockers', () => {
  const radio = { shocker: 12345, model: 'caixianlin' } as const;

  it('goes together with the only OpenShock when its account says its number and model', () => {
    expect(planFor(open, [openshock('collar')], { collar: radio }, []).sure).toEqual([{ device: 'collar', ...radio }]);
    // The account of a PiShock says that its hub still has that firmware.
    expect(planFor(open, [openshock('collar'), pishock('cuff', 420)], { collar: radio }, []).sure).toHaveLength(1);
  });

  for (const [why, devices, radios, known] of [
    ['there are two', [openshock('collar'), openshock('cuff')], { collar: radio, cuff: { shocker: 7, model: 'd80' } }, []],
    ['nobody knows the number of another one', [openshock('collar'), openshock('cuff')], { collar: radio, cuff: null }, []],
    ['nobody knows its number', [openshock('collar')], { collar: null }, []],
    ['a PiShock without its account may have changed its firmware', [openshock('collar'), pishock('cuff', 420, [])], { collar: radio }, []],
    ['this computer had the hub of a PiShock', [openshock('collar'), pishock('cuff', 420)], { collar: radio }, [{ device: 'cuff', shocker: 420 }]],
    ['this computer already has another one on it', [openshock('collar')], { collar: radio }, [{ device: 'gone', shocker: 7, model: 'd80' }]],
  ] as Array<[string, Mine[], Radios, Array<{ device: string; shocker: number; model?: 'd80' }>]>)
    it(`asks when ${why}`, () => expect(planFor(open, devices, radios, known).sure).toEqual([]));

  it('says what each device is called by radio, and which ones have to be asked', () => {
    const plan = planFor(open, [openshock('collar'), openshock('cuff'), pishock('pi', 420), pishock('share', null)], { collar: radio, cuff: null }, []);
    expect(plan.ask).toEqual([{ device: 'collar', radio }, { device: 'cuff', radio: null }]);
    expect(plan.flashed).toEqual([{ device: 'pi', shocker: 420 }]);
  });

  it('does not offer a number that cannot go by radio', () => {
    expect(planFor(open, [pishock('pi', 1_234_567)], none, []).flashed).toEqual([]);
  });

  it('is only about one device when it was opened from it, also when that one was a PiShock', () => {
    const devices = [openshock('collar'), openshock('cuff'), pishock('pi', 420), pishock('share', null)];
    const radios = { collar: radio, cuff: null };
    expect(planFor(open, devices, radios, [], 'collar')).toEqual({ sure: [{ device: 'collar', ...radio }], here: [], flashed: [], ask: [] });
    expect(planFor(open, devices, radios, [], 'cuff')).toMatchObject({ sure: [], flashed: [], ask: [{ device: 'cuff', radio: null }] });
    expect(planFor(open, devices, radios, [], 'pi')).toMatchObject({ sure: [], flashed: [{ device: 'pi', shocker: 420 }], ask: [] });
    expect(planFor(open, devices, radios, [], 'share')).toMatchObject({ sure: [], flashed: [{ device: 'share', shocker: null }], ask: [] });
  });
});

describe('a device whose change of firmware did not end, with what this browser wrote down of it', () => {
  const was = { collar: { shocker: 420, model: 'petrainer' } } as const;
  const lost = { ...pishock('collar', null), ways: [] };

  it('is offered with that number, and never put together without asking', () => {
    expect(planFor(open, [lost], none, [], undefined, was)).toEqual({ sure: [], here: [], flashed: [{ device: 'collar', shocker: 420 }], ask: [] });
    expect(planFor(open, [{ ...lost, kind: 'openshock' }], { collar: null }, [], 'collar', was)).toMatchObject({ sure: [], ask: [{ device: 'collar', radio: null }] });
    expect(planFor(next(420, 421), [lost], none, [], undefined, was)).toMatchObject({ sure: [], ask: [{ shocker: 420, maybe: ['collar'] }, { shocker: 421, maybe: ['collar'] }] });
  });

  it('has its number from its way once it has one', () => {
    expect(planFor(open, [pishock('collar', null)], none, [], undefined, was).flashed).toEqual([]);
    expect(planFor(open, [pishock('collar', 7)], none, [], undefined, was).flashed).toEqual([{ device: 'collar', shocker: 7 }]);
  });
});

it('finds a name that no other device has', () => {
  expect(freeName(['Banda'], 'Collar')).toBe('Collar');
  expect(freeName(['Collar', 'Collar 2', 'collar 3'], 'Collar')).toBe('Collar 4');
});
