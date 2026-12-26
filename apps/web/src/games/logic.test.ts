import { describe, expect, it } from 'vitest';
import { DemoClient } from '../api/demo';
import {
  canPlayGames,
  createRouletteRound,
  pullRouletteChamber,
  runRoulettePull,
  scoreGuess,
  sendGuessPulse,
} from './logic';

describe('Ruleta rusa', () => {
  it('fires on the exact live chamber and clamps intensity and duration to the grant', async () => {
    const api = new DemoClient();
    const devices = await api.devices();
    const invited = devices.find((d) => d.id === 'banda-ines')!; // cap 60, maxDuration 15s, games: true
    expect(canPlayGames(invited)).toBe(true);

    let round = createRouletteRound(2); // 3rd pull is live (0-indexed)
    const r1 = await runRoulettePull(api, invited, round, { mode: 'vibrate', intensity: 90, durationMs: 2000 });
    expect(r1.hit).toBe(false);
    expect(r1.command).toBe(null);
    expect(api.commandLog).toHaveLength(0);

    round = r1.round;
    const r2 = await runRoulettePull(api, invited, round, { mode: 'vibrate', intensity: 90, durationMs: 2000 });
    expect(r2.hit).toBe(false);
    expect(api.commandLog).toHaveLength(0);

    round = r2.round;
    const r3 = await runRoulettePull(api, invited, round, { mode: 'vibrate', intensity: 90, durationMs: 30_000 });
    expect(r3.hit).toBe(true);
    expect(r3.round.done).toBe(true);
    expect(r3.command).toEqual({ mode: 'vibrate', intensity: 60, durationMs: 15_000 });
    expect(r3.frame?.acknowledgedLevel).toBe(60);
    expect(api.commandLog).toHaveLength(1);
    expect(api.commandLog[0]?.command).toEqual({ mode: 'vibrate', intensity: 60, durationMs: 15_000 });
  });

  it('refuses to play when grant.games is false', async () => {
    const api = new DemoClient();
    const devices = await api.devices();
    const banda = devices.find((d) => d.id === 'banda-ines')!;
    const noGames = { ...banda, grant: { ...banda.grant, games: false } };
    expect(canPlayGames(noGames)).toBe(false);
    const round = createRouletteRound(0);
    await expect(
      runRoulettePull(api, noGames, round, { mode: 'vibrate', intensity: 20, durationMs: 1000 }),
    ).rejects.toThrow('games_denied');
  });

  it('refuses a mode the grant does not allow', async () => {
    const api = new DemoClient();
    const devices = await api.devices();
    const invited = devices.find((d) => d.id === 'banda-ines')!; // shock: false
    const round = createRouletteRound(0);
    await expect(
      runRoulettePull(api, invited, round, { mode: 'shock', intensity: 30, durationMs: 1000 }),
    ).rejects.toThrow('mode_denied');
  });

  it('allows the owner full range including Electro up to 100', async () => {
    const api = new DemoClient();
    const devices = await api.devices();
    const owned = devices.find((d) => d.id === 'collar-tuyo')!;
    const round = createRouletteRound(0);
    const res = await runRoulettePull(api, owned, round, { mode: 'shock', intensity: 95, durationMs: 2000 });
    expect(res.hit).toBe(true);
    expect(res.command).toEqual({ mode: 'shock', intensity: 95, durationMs: 2000 });
    expect(res.frame?.acknowledgedLevel).toBe(95);
  });

  it('stops advancing after the live chamber fires', async () => {
    const api = new DemoClient();
    const [device] = await api.devices();
    const step1 = pullRouletteChamber(createRouletteRound(0), device!, 'vibrate', 30, 1000);
    expect(step1.hit).toBe(true);
    const step2 = pullRouletteChamber(step1.round, device!, 'vibrate', 30, 1000);
    expect(step2.hit).toBe(false);
    expect(step2.command).toBe(null);
  });
});

describe('Adivina la intensidad', () => {
  it('scores guesses by distance with literal values', () => {
    expect(scoreGuess(40, 40)).toEqual({ target: 40, guess: 40, distance: 0, points: 100, label: 'Exacto' });
    expect(scoreGuess(40, 36)).toEqual({ target: 40, guess: 36, distance: 4, points: 92, label: 'Muy cerca' });
    expect(scoreGuess(40, 28)).toEqual({ target: 40, guess: 28, distance: 12, points: 76, label: 'Cerca' });
    expect(scoreGuess(40, 10)).toEqual({ target: 40, guess: 10, distance: 30, points: 40, label: 'Lejos' });
    expect(scoreGuess(90, 10)).toEqual({ target: 90, guess: 10, distance: 80, points: 0, label: 'Lejos' });
  });

  it('never sends output beyond the agreed level or the grant cap', async () => {
    const api = new DemoClient();
    const devices = await api.devices();
    const invited = devices.find((d) => d.id === 'banda-ines')!; // cap 60
    const res = await sendGuessPulse(api, invited, {
      mode: 'vibrate',
      level: 55,
      agreedCap: 35,
      durationMs: 1000,
    });
    expect(res.command).toEqual({ mode: 'vibrate', intensity: 35, durationMs: 1000 });
    expect(res.frame.acknowledgedLevel).toBe(35);
    expect(api.commandLog[0]?.command).toEqual({ mode: 'vibrate', intensity: 35, durationMs: 1000 });
  });
});
