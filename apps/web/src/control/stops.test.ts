import { expect, it } from 'vitest';
import { shareOf, steps, stopAt, stopBeside, stopToward, timeStops } from './stops';

const tap = timeStops(300, 10_000);

it('keeps a second well away from the shortest time, and both ends within reach', () => {
  expect(shareOf(tap, 300)).toBe(0);
  expect(shareOf(tap, 1000)).toBeGreaterThan(0.2);
  expect(shareOf(tap, 10_000)).toBe(1);
  expect([stopAt(tap, -1), stopAt(tap, 0), stopAt(tap, 1), stopAt(tap, 2)]).toEqual([300, 300, 10_000, 10_000]);
});

it('takes finer steps the shorter the time', () => {
  expect([stopBeside(tap, 300, true), stopBeside(tap, 2000, true), stopBeside(tap, 5000, true)]).toEqual([400, 2500, 6000]);
  expect([stopBeside(tap, 400, false), stopBeside(tap, 2500, false), stopBeside(tap, 6000, false)]).toEqual([300, 2000, 5000]);
});

it('ends on the limit of the grant, whatever it is', () => {
  expect(timeStops(300, 500)).toEqual([300, 400, 500]);
  expect(timeStops(300, 2350).slice(-2)).toEqual([2000, 2350]);
  expect(timeStops(300, 15_000).slice(-2)).toEqual([14_000, 15_000]);
  expect(timeStops(300, 300)).toEqual([300]);
});

it('stays put at the ends, and on a dial with one stop', () => {
  expect([stopBeside(tap, 300, false), stopBeside(tap, 10_000, true)]).toEqual([300, 10_000]);
  expect([shareOf([300], 300), stopAt([300], 0.7), stopBeside([300], 300, true)]).toEqual([0, 300, 300]);
});

it('stands between two stops for a value that is neither, and leaves it for the nearest one', () => {
  expect(shareOf([0, 10, 20], 5)).toBe(0.25);
  expect([stopBeside([0, 10, 20], 5, true), stopBeside([0, 10, 20], 5, false)]).toEqual([10, 0]);
});

it('moves a whole stop for the smallest move of the keyboard, and lands on the nearest one after a longer move', () => {
  expect([stopToward(tap, 10_000, 9903), stopToward(tap, 5000, 5097)]).toEqual([9000, 6000]);
  expect([stopToward(tap, 1000, 820), stopToward(tap, 1000, 1000), stopToward(tap, 300, 10_000)]).toEqual([800, 1000, 10_000]);
});

it('counts every level up to the limit', () => {
  expect(steps(0, 3)).toEqual([0, 1, 2, 3]);
  expect(steps(25, 40, 5)).toEqual([25, 30, 35, 40]);
});
