/**
 * Pure SVG geometry for the six charts (FR-6). No JSX, no DOM, no library —
 * the ticket's instruction is "argue for a charting dependency before adding
 * one," and a line at this scale (≤30 points) is a `points.map` away from
 * an SVG `<path>`. Kept here, once, rather than reimplemented per component,
 * the same reason `chat/model/` exists: the rule is worth a five-line test,
 * not a bug found by looking at a chart.
 */

function round(value: number): number {
  // SVG doesn't need float precision beyond a pixel; keeps snapshot-style
  // assertions (and rendered `d` strings) short and stable.
  return Math.round(value * 100) / 100;
}

/** Builds an SVG `<path d="…">` connecting `values` left to right, scaled into `[0, height]`. */
export function linePath(values: readonly number[], width: number, height: number): string {
  if (values.length < 2) return '';

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;

  const points = values.map((value, index) => {
    const x = round((index / (values.length - 1)) * width);
    // range === 0: every value is equal — draw a flat line at mid-height
    // rather than dividing by zero (a constant series, most often all-zero,
    // is real data, not the empty state).
    const y = range === 0 ? height / 2 : round(height - ((value - min) / range) * height);
    return `${x} ${y}`;
  });

  return `M ${points.join(' L ')}`;
}

/** Scales each value proportionally to the largest one, into `[0, size]` — bar heights or widths alike. */
export function proportionalScale(values: readonly number[], size: number): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return values.map(() => 0);

  return values.map((value) => round((value / max) * size));
}
