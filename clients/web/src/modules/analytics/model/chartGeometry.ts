/**
 * Pure SVG geometry for the six charts (FR-6). No JSX, no DOM, no library —
 * the ticket's instruction is "argue for a charting dependency before adding
 * one," and a line at this scale (≤90 points) is a `points.map` away from
 * an SVG `<path>`. Kept here, once, rather than reimplemented per component,
 * the same reason `chat/model/` exists: the rule is worth a five-line test,
 * not a bug found by looking at a chart.
 */

function round(value: number): number {
  // SVG doesn't need float precision beyond a pixel; keeps snapshot-style
  // assertions (and rendered `d` strings) short and stable.
  return Math.round(value * 100) / 100;
}

/**
 * The top of a day-series y-axis. **Always anchored at zero**, never at the
 * series minimum (T28).
 *
 * This is the number `LineChart` prints beside the top gridline, so the
 * domain has to be the one a reader would assume from seeing a `0` at the
 * baseline. Scaling `min → bottom` instead — which is what this module did
 * until T28 — meant a series of `[10, 12, 11]` drew 10 hard on the floor, and
 * a reader with an axis in front of them would have read that as zero.
 */
export function axisMax(values: readonly number[]): number {
  return Math.max(0, ...values);
}

export interface LinePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Where each value sits inside a `width × height` box, left to right, with
 * `y = height` meaning zero and `y = 0` meaning `axisMax(values)`.
 *
 * ## An all-zero window is drawn on the floor, not in the middle
 *
 * This used to put a constant series at **mid-height** — a deliberate,
 * asserted decision (`chartGeometry.test.ts`) taken when nothing on the chart
 * carried a scale: with no axis, mid-height at least looked like a line rather
 * than like a border. T27 measured what that costs on real data
 * (`registrations-per-day` answered thirty genuine zeroes) and T28 reversed
 * it, because the chart now prints its axis: a flat line halfway up a box
 * labelled `0` at the bottom and `16` at the top is not a stylistic choice any
 * more, it is a wrong number on screen. Zero is drawn at zero.
 */
export function linePoints(values: readonly number[], width: number, height: number): LinePoint[] {
  if (values.length === 0) return [];

  const max = axisMax(values);
  const step = values.length === 1 ? 0 : width / (values.length - 1);

  return values.map((value, index) => ({
    x: round(index * step),
    // max === 0: nothing happened on any day in the window. Every point is on
    // the baseline, which is where zero is.
    y: round(max === 0 ? height : height - (value / max) * height),
  }));
}

/** Builds an SVG `<path d="…">` connecting `values` left to right, scaled into `[0, height]`. */
export function linePath(values: readonly number[], width: number, height: number): string {
  const points = linePoints(values, width, height);
  if (points.length < 2) return '';

  return `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')}`;
}

/**
 * The same line, closed down to the baseline and back — the filled area under
 * it. Weight under the curve is what stops two different series from reading
 * as the same hairline sketch (T28); the numbers beside it are what tell them
 * apart, but the fill is what makes a reader look.
 */
export function areaPath(values: readonly number[], width: number, height: number): string {
  const line = linePath(values, width, height);
  if (line === '') return '';

  return `${line} L ${round(width)} ${round(height)} L 0 ${round(height)} Z`;
}

/** Scales each value proportionally to the largest one, into `[0, size]` — bar heights or widths alike. */
export function proportionalScale(values: readonly number[], size: number): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return values.map(() => 0);

  return values.map((value) => round((value / max) * size));
}
