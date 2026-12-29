import { expect, it } from 'vitest';
import { heartPlayer, readBpm, type Rule } from './heart';

const bytes = (...b: number[]) => new DataView(new Uint8Array(b).buffer);

it('reads one and two byte pulses, and nothing without skin contact', () => {
  expect(readBpm(bytes(0x00, 72))).toBe(72);
  expect(readBpm(bytes(0x01, 0x2c, 0x01))).toBe(300);
  expect(readBpm(bytes(0x06, 88, 1, 2))).toBe(88);
  expect(readBpm(bytes(0x04, 88))).toBeNull();
  expect(readBpm(bytes(0x00, 0))).toBeNull();
  expect(readBpm(bytes(0x01, 72))).toBeNull();
  expect(readBpm(bytes())).toBeNull();
});

const levels = (rule: Rule, pulses: Array<number | null>, limit = 120) => {
  let bpm: number | null = null;
  const at = heartPlayer(() => ({ rule, limit, range: [10, 50], bpm }));
  return pulses.map((p, i) => ((bpm = p), at(i * 1000)));
};

it('grows with the pulse, from resting up to the limit', () => {
  expect(levels('gradual', [50, 60, 90, 120, 170, null])).toEqual([10, 10, 30, 50, 50, 0]);
});

it('gives the whole level only past the limit, above or below', () => {
  expect(levels('above', [119, 120, 121, null])).toEqual([0, 0, 50, 0]);
  expect(levels('below', [119, 120, 121, null])).toEqual([50, 0, 0, 0]);
});

it('beats at the pace of the heart, stronger the faster it goes', () => {
  const at = heartPlayer(() => ({ rule: 'beats', limit: 120, range: [10, 50], bpm: 120 }));
  expect([0, 200, 300, 499, 500, 750].map(at)).toEqual([50, 50, 0, 0, 50, 0]);
  const slow = heartPlayer(() => ({ rule: 'beats', limit: 120, range: [10, 50], bpm: 60 }));
  expect([0, 400, 600, 1000].map(slow)).toEqual([10, 10, 0, 10]);
});
