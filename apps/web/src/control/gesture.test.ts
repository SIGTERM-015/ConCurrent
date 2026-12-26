import { describe, expect, it } from 'vitest';
import { hapticFor, levelForTravel, levelWord, ownerLevelForTravel, ridgeLoad, stepLevel } from './gesture';

describe('resistance curve', () => {
  it('starts at the agreed level with no travel', () => {
    expect(levelForTravel(0, 24, 60)).toBe(24);
  });
  it('gives more of the range early and less near the cap', () => {
    expect(levelForTravel(0.1, 24, 60)).toBe(37);
    expect(levelForTravel(0.2, 24, 60)).toBe(48);
    expect(levelForTravel(0.3, 24, 60)).toBe(56);
    expect(levelForTravel(0.35, 24, 60)).toBe(59);
  });
  it('stops dead at the cap however far the finger goes', () => {
    expect(levelForTravel(0.4, 24, 60)).toBe(60);
    expect(levelForTravel(3, 24, 60)).toBe(60);
  });
  it('goes down linearly below the start and never under zero', () => {
    expect(levelForTravel(-0.1, 24, 60)).toBe(16);
    expect(levelForTravel(-1, 24, 60)).toBe(0);
  });
  it('clamps a start above the cap to the cap', () => {
    expect(levelForTravel(0, 80, 60)).toBe(60);
  });
});

describe('owner drag', () => {
  it('is even: one print height is the whole range, so ten pixels move about three levels', () => {
    const print = 300;
    expect(ownerLevelForTravel(3 / print, 20)).toBe(21);
    expect(ownerLevelForTravel(10 / print, 20)).toBe(23);
    expect(ownerLevelForTravel(-10 / print, 20)).toBe(17);
    expect(ownerLevelForTravel(0.8, 20)).toBe(100);
    expect(ownerLevelForTravel(-0.2, 20)).toBe(0);
  });
  it('can land on every level', () => {
    const reached = new Set(Array.from({ length: 401 }, (_, px) => ownerLevelForTravel((px - 100) / 300, 20)));
    expect(reached.size).toBe(101);
  });
});

describe('keyboard and stepper', () => {
  it('moves one step and holds at the cap and at zero', () => {
    expect(stepLevel(24, 1, 60)).toBe(25);
    expect(stepLevel(60, 1, 60)).toBe(60);
    expect(stepLevel(58, 5, 60)).toBe(60);
    expect(stepLevel(0, -1, 60)).toBe(0);
  });
});

describe('level words', () => {
  it('names levels in Spanish', () => {
    expect(levelWord(0, 60)).toBe('Calma');
    expect(levelWord(10, 60)).toBe('Leve');
    expect(levelWord(24, 60)).toBe('Suave');
    expect(levelWord(40, 60)).toBe('Medio');
    expect(levelWord(60, 60)).toBe('Firme');
    expect(levelWord(100, 100)).toBe('Máximo');
  });
  it('never names a word past the cap', () => {
    expect(levelWord(95, 30)).toBe('Suave');
  });
});

describe('haptics', () => {
  it('knocks hard at the cap', () => {
    expect(hapticFor(59, 60, 60)).toEqual([22, 18, 55]);
  });
  it('ticks every five levels, stronger near the top', () => {
    expect(hapticFor(24, 25, 60)).toBe(7);
    expect(hapticFor(49, 50, 60)).toBe(15);
    expect(hapticFor(25, 26, 60)).toBe(null);
    expect(hapticFor(30, 30, 60)).toBe(null);
  });
});

describe('ridge load', () => {
  it('widens with pressure and level', () => {
    expect(ridgeLoad(0.5, 24, 60)).toBeCloseTo(0.081, 6);
    expect(ridgeLoad(1, 60, 60)).toBeCloseTo(0.13, 6);
  });
});
