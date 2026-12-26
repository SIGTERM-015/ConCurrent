// Pure mini-game logic: Ruleta rusa (six chambers, one live) and Adivina la intensidad (scored by distance).
// Both games respect the player's grant and send real commands through ApiClient.
import { longestMs, type Command, type StateFrame } from '@concurrent/core';
import { allowedModes, type ApiClient, type Device, type Mode } from '../api/client';
import { clampLevel } from '../control/gesture';

export const ROULETTE_CHAMBERS = 6;
export const DEFAULT_PULSE_MS = 1000;

export function canPlayGames(device: Device): boolean {
  return device.owner || device.grant.games;
}

export function gameModes(device: Device): Mode[] {
  return allowedModes(device);
}

/** Bound a requested game intensity by the device's grant (or 100 for owner). */
export function boundIntensity(level: number, device: Device): number {
  const max = device.owner ? 100 : device.grant.maxIntensity;
  return clampLevel(level, max);
}

/** Bound a requested game duration (ms) by the device's grant (or up to 15s for owner). */
export function boundDurationMs(durationMs: number, device: Device): number {
  const maxMs = device.owner ? 15_000 : Math.min(15_000, longestMs(device.grant));
  const clamped = Math.min(Math.max(Math.round(durationMs), 300), maxMs);
  return Math.max(0, clamped);
}

export type RouletteRound = {
  /** 0..5, next chamber index to pull. */
  chamber: number;
  /** 0..5, index of the single live chamber. */
  liveChamber: number;
  /** Chambers already pulled: 'empty' | 'live'. */
  history: Array<'empty' | 'live'>;
  done: boolean;
  fired: boolean;
};

export function createRouletteRound(liveChamber: number): RouletteRound {
  const live = ((Math.floor(liveChamber) % ROULETTE_CHAMBERS) + ROULETTE_CHAMBERS) % ROULETTE_CHAMBERS;
  return {
    chamber: 0,
    liveChamber: live,
    history: [],
    done: false,
    fired: false,
  };
}

export type RouletteStep = {
  round: RouletteRound;
  hit: boolean;
  command: Command | null;
};

/**
 * Pull the next chamber. When it is the live chamber, returns the exact command to send,
 * clamped to the player's grant. Returns null command on empty chambers.
 */
export function pullRouletteChamber(
  round: RouletteRound,
  device: Device,
  mode: Mode,
  intensity: number,
  durationMs = DEFAULT_PULSE_MS,
): RouletteStep {
  if (round.done || round.chamber >= ROULETTE_CHAMBERS) {
    return { round, hit: false, command: null };
  }
  const hit = round.chamber === round.liveChamber;
  const next: RouletteRound = {
    chamber: round.chamber + 1,
    liveChamber: round.liveChamber,
    history: [...round.history, hit ? 'live' : 'empty'],
    done: hit || round.chamber + 1 >= ROULETTE_CHAMBERS,
    fired: round.fired || hit,
  };
  if (!hit) return { round: next, hit: false, command: null };
  const clampedIntensity = boundIntensity(intensity, device);
  const clampedDuration = boundDurationMs(durationMs, device);
  const command: Command = {
    mode,
    intensity: clampedIntensity,
    durationMs: Math.max(1, clampedDuration),
  };
  return { round: next, hit: true, command };
}

export async function runRoulettePull(
  api: ApiClient,
  device: Device,
  round: RouletteRound,
  config: { mode: Mode; intensity: number; durationMs?: number },
): Promise<{ round: RouletteRound; hit: boolean; command: Command | null; frame: StateFrame | null }> {
  if (!canPlayGames(device)) throw new Error('games_denied');
  if (!gameModes(device).includes(config.mode)) throw new Error('mode_denied');
  const step = pullRouletteChamber(round, device, config.mode, config.intensity, config.durationMs ?? DEFAULT_PULSE_MS);
  if (!step.command) return { ...step, frame: null };
  const frame = await api.sendCommand(device.id, step.command);
  return { ...step, frame };
}

export type GuessScore = {
  target: number;
  guess: number;
  distance: number;
  points: number;
  label: string;
};

/**
 * Score a guess in "Adivina la intensidad".
 * 100 points on exact match, minus 2 points per unit of distance (clamped to 0..100).
 */
export function scoreGuess(target: number, guess: number): GuessScore {
  const distance = Math.abs(Math.round(target) - Math.round(guess));
  const points = Math.max(0, 100 - distance * 2);
  const label =
    distance === 0
      ? 'Exacto'
      : distance <= 5
        ? 'Muy cerca'
        : distance <= 15
          ? 'Cerca'
          : 'Lejos';
  return { target: Math.round(target), guess: Math.round(guess), distance, points, label };
}

/**
 * Send the partner's chosen level in "Adivina la intensidad".
 * Strictly bounded by the agreed ceiling (`agreedCap`) AND the player's grant,
 * so the device never receives output beyond the agreed level.
 */
export async function sendGuessPulse(
  api: ApiClient,
  device: Device,
  config: { mode: Mode; level: number; agreedCap: number; durationMs?: number },
): Promise<{ command: Command; frame: StateFrame }> {
  if (!canPlayGames(device)) throw new Error('games_denied');
  if (!gameModes(device).includes(config.mode)) throw new Error('mode_denied');
  const ceiling = Math.min(boundIntensity(config.agreedCap, device), boundIntensity(device.cap, device));
  const intensity = clampLevel(config.level, ceiling);
  const durationMs = Math.max(1, boundDurationMs(config.durationMs ?? DEFAULT_PULSE_MS, device));
  const command: Command = { mode: config.mode, intensity, durationMs };
  const frame = await api.sendCommand(device.id, command);
  return { command, frame };
}
