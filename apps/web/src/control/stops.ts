// Where the knob of a dial can stand. Pure: a dial is the list of its values, evenly spaced along it.
import { clamp } from './gesture';

/** The values in order, at least one. */
export type Stops = readonly number[];

export const steps = (from: number, to: number, by = 1): number[] => Array.from({ length: Math.max(0, Math.floor((to - from) / by)) + 1 }, (_, i) => from + i * by);

/** Times get further apart as they grow, so the short ones, which people use most, are not all at the bottom. */
export const timeStops = (min: number, max: number): number[] => [
  ...[...steps(min, 2000, 100), ...steps(2500, 5000, 500), ...steps(6000, Math.max(6000, max), 1000)].filter((ms) => ms < max),
  max,
];

/** How far along the dial a value is, from 0 to 1. A value between two stops stands between them. */
export function shareOf(stops: Stops, value: number): number {
  const next = stops.findIndex((stop) => stop >= value);
  if (next === 0 || stops.length < 2) return 0;
  if (next < 0) return 1;
  const [below, above] = [stops[next - 1]!, stops[next]!];
  return (next - 1 + (value - below) / (above - below)) / (stops.length - 1);
}

/** The stop nearest to a point of the dial. */
export const stopAt = (stops: Stops, share: number) => stops[Math.round(clamp(share) * (stops.length - 1))]!;

/** Where a slider moved by the browser lands: the nearest stop, and always a new one, however little it moved. */
export function stopToward(stops: Stops, from: number, to: number): number {
  if (to === from) return from;
  const nearest = stops.reduce((best, stop) => (Math.abs(stop - to) < Math.abs(best - to) ? stop : best));
  return nearest === from ? stopBeside(stops, from, to > from) : nearest;
}

/** − and +: the stop before or after a value. */
export const stopBeside = (stops: Stops, value: number, up: boolean) =>
  up ? (stops.find((stop) => stop > value) ?? stops.at(-1)!) : (stops.filter((stop) => stop < value).at(-1) ?? stops[0]!);
