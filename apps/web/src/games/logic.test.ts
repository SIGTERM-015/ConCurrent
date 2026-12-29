import { describe, expect, it } from 'vitest';
import { DemoClient } from '../api/demo';
import { fired, howClose, newRoulette, playable, pull } from './logic';

const device = async (id: string) => (await new DemoClient().devices()).find((d) => d.id === id)!;

describe('who can play', () => {
  it('is the owner, and whoever was given the games and a mode', async () => {
    const lent = await device('band-ines');
    expect(playable(await device('collar-yours'))).toBe(true);
    expect(playable(lent)).toBe(true);
    expect(playable({ ...lent, grant: { ...lent.grant, games: false } })).toBe(false);
    expect(playable({ ...lent, grant: { ...lent.grant, vibrate: false, sound: false, shock: false } })).toBe(false);
  });
});

describe('Roulette', () => {
  it('fires on the live chamber and not before', () => {
    let round = newRoulette(() => 0.4);
    const shots = [];
    for (let i = 0; i < 3; i++) shots.push(fired((round = pull(round))));
    expect(shots).toEqual([false, false, true]);
  });
  it('always fires by the sixth', () => {
    let round = newRoulette(() => 0.999);
    for (let i = 0; i < 5; i++) expect(fired((round = pull(round)))).toBe(false);
    expect(fired(pull(round))).toBe(true);
  });
  it('begins another round after firing', () => {
    expect(pull({ live: 0, pulled: 1 }, () => 0.5)).toEqual({ live: 3, pulled: 1 });
  });
});

it('Guess says how close the guess was', () => {
  expect([40, 36, 28, 10].map((guess) => howClose(40, guess))).toEqual(['Exacto', 'Casi', 'Cerca', 'Lejos']);
});
