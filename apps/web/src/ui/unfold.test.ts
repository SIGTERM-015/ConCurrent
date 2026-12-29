import { describe, expect, it } from 'vitest';
import { whole } from './number';
import { place } from './unfold';

const phone = { left: 0, top: 0, right: 390, bottom: 844 };
const row = (top: number, left = 280, right = 370) => ({ left, right, top, bottom: top + 44 });

describe('where a list goes', () => {
  it('goes under what opened it, against the side that it is on', () => {
    expect(place(row(100), { width: 200, height: 300 }, phone)).toEqual({ left: 170, top: 150, height: 300 });
    expect(place(row(100, 20, 90), { width: 200, height: 300 }, phone)).toEqual({ left: 20, top: 150, height: 300 });
  });
  it('goes over it when only there it fits', () => {
    expect(place(row(700), { width: 200, height: 300 }, phone)).toEqual({ left: 170, top: 394, height: 300 });
  });
  it('is cut to the side with more room when it fits on neither', () => {
    expect(place(row(500), { width: 200, height: 900 }, phone)).toEqual({ left: 170, top: 12, height: 482 });
    expect(place(row(200), { width: 200, height: 900 }, phone)).toEqual({ left: 170, top: 250, height: 582 });
  });
  it('a whole one goes over what opened it instead of being cut', () => {
    expect(place(row(260), { width: 310, height: 380 }, { left: 0, top: 0, right: 320, bottom: 568 }, true)).toEqual({ left: 5, top: 176, height: 380 });
  });
  it('stays in what the keyboard of a phone leaves in sight', () => {
    expect(place(row(300), { width: 200, height: 200 }, { ...phone, bottom: 400 })).toEqual({ left: 170, top: 94, height: 200 });
  });
});

it('reads only whole numbers inside their limits', () => {
  expect(['7', ' 7 ', '0', '65535', '65536', '', '-1', '1.5', '1e3', 'x'].map((text) => whole(text, 0, 65535))).toEqual([7, 7, 0, 65535, null, null, null, null, null, null]);
});
