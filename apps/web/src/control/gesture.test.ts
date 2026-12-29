import { describe, expect, it } from 'vitest';
import { hapticFor, levelAlong, levelForShare, levelForTravel, levelWord, ownerLevelForTravel, shareShown, shareToKeep } from './gesture';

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

describe('level words', () => {
  it('names levels', () => {
    expect(levelWord(0, 60)).toBe('Nada');
    expect(levelWord(10, 60)).toBe('Leve');
    expect(levelWord(24, 60)).toBe('Suave');
    expect(levelWord(40, 60)).toBe('Medio');
    expect(levelWord(60, 60)).toBe('Fuerte');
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

describe('several devices together', () => {
  it('gives each one the same share of its own cap, rounded down', () => {
    // From 100, to 100, 40, 25 and 0.
    const from100 = (level: number) => [100, 40, 25, 0].map((cap) => levelAlong(level, 100, cap));
    expect(from100(0)).toEqual([0, 0, 0, 0]);
    expect(from100(1)).toEqual([1, 1, 1, 0]);
    expect(from100(20)).toEqual([20, 8, 5, 0]);
    expect(from100(50)).toEqual([50, 20, 12, 0]);
    expect(from100(99)).toEqual([99, 39, 24, 0]);
    expect(from100(100)).toEqual([100, 40, 25, 0]);
  });
  it('does it too when the one that leads has the low cap', () => {
    const from = (cap: number, level: number) => [100, 40, 25, 0].map((theirs) => levelAlong(level, cap, theirs));
    expect(from(40, 1)).toEqual([2, 1, 1, 0]);
    expect(from(40, 20)).toEqual([50, 20, 12, 0]);
    expect(from(40, 39)).toEqual([97, 39, 24, 0]);
    expect(from(40, 40)).toEqual([100, 40, 25, 0]);
    expect(from(25, 1)).toEqual([4, 1, 1, 0]);
    expect(from(25, 25)).toEqual([100, 40, 25, 0]);
  });
  it('takes a level above the cap as the cap, and nothing from a cap of 0', () => {
    expect(levelAlong(60, 40, 100)).toBe(100);
    expect(levelAlong(-5, 40, 100)).toBe(0);
    expect(levelAlong(20, 0, 100)).toBe(0);
  });
  it('never gives more than the cap or than the share, for every level of every cap', () => {
    for (let cap = 1; cap <= 100; cap++)
      for (let theirs = 1; theirs <= 100; theirs++)
        for (let level = 0; level <= cap; level++) {
          const got = levelAlong(level, cap, theirs);
          const fair = got <= theirs && got >= 0 && (got * cap <= level * theirs || got === 1) && (got > 0) === (level > 0);
          if (!fair || (level === cap && got !== theirs) || (cap === theirs && got !== level)) expect.fail(`${level} of ${cap} gave ${got} of ${theirs}`);
        }
  });
  it('keeps and shows a level as a share', () => {
    expect([0, 20, 50, 100].map((share) => levelForShare(share, 25))).toEqual([0, 5, 12, 25]);
    expect(levelForShare(20, 4)).toBe(0);
    expect([0, 1, 12, 24, 25].map((level) => shareShown(level, 25))).toEqual([0, 4, 48, 96, 100]);
    expect([shareShown(0, 0), shareToKeep(5, 0)]).toEqual([0, 0]);
    for (let cap = 1; cap <= 100; cap++) for (let level = 0; level <= cap; level++) if (levelForShare(shareToKeep(level, cap), cap) !== level) expect.fail(`${level} of ${cap}`);
  });
});
