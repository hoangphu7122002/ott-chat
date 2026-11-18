import type { DailyPoint } from './days';
import { percentChange, totalOf } from './series';

export interface Delta {
  /** `current - previous`, rounded to `digits`. */
  readonly diff: number;
  /** `undefined` when the previous period was zero: a percentage of nothing is not a number. */
  readonly percent: number | undefined;
  readonly direction: 'up' | 'down' | 'flat';
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * How a figure moved against the period before it, computed from the range data
 * already on screen (no extra request). The absolute difference is always there;
 * the percentage only when there is something to divide by. Comparing the
 * *rounded* difference keeps `12.3 → 12.3` from reading as a rise of `0.0000001`.
 */
export function deltaOf(current: number, previous: number, digits = 0): Delta {
  const diff = roundTo(current - previous, digits);
  return {
    diff,
    percent: percentChange(current, previous),
    direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
  };
}

/** Mean per day over a window of `days` days (not over the points: a gap-filled series has one per day anyway). */
export function perDay(total: number, days: number): number {
  return days > 0 ? total / days : 0;
}

/** Mean of a day series; `0` for an empty one. Not for summing quantities such as DAU across days. */
export function averageOf(points: readonly DailyPoint[]): number {
  return points.length === 0 ? 0 : totalOf(points) / points.length;
}

/** `numerator / denominator`, or `0` when there is no denominator. */
export function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}
