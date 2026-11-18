/**
 * The pure rules behind the "Group membership" card and the empty states.
 * No JSX, no hooks: each is a five-line unit test rather than a bug found by
 * looking at a chart.
 */

/** One UTC day of group churn, the shape `GET /analytics/membership-churn` returns. */
export interface ChurnDay {
  readonly day: string;
  readonly joined: number;
  readonly left: number;
}

export interface DivergingColumn {
  readonly day: string;
  /** `null` = tracking had not begun on this day, which is not the same as 0. */
  readonly joined: number | null;
  readonly left: number | null;
  /** Bar heights in px: joined grows up from the zero line, left grows down. 0 means no bar at all. */
  readonly upPx: number;
  readonly downPx: number;
}

export interface DivergingSeries {
  readonly columns: readonly DivergingColumn[];
  /** The one scale both directions share, so 5 joined and 5 left are the same length. */
  readonly max: number;
}

/** The shortest a non-zero bar may be, in px: a 1-in-200 value must still be a visible mark. */
export const MIN_BAR_PX = 3;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Scales `values` into `[0, size]` px against the largest value (linear — no log
 * scale, so a bar still means a length). A zero stays 0; any other value gets at
 * least `floor`px so the smallest are readable.
 */
export function scaleBars(values: readonly number[], size: number, floor: number = MIN_BAR_PX): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return values.map(() => 0);
  return values.map((value) =>
    value <= 0 ? 0 : round(Math.min(size, Math.max(floor, (value / max) * size))),
  );
}

/**
 * Joined up, left down, one shared scale. Days before `since` (a UTC
 * `YYYY-MM-DD`, when tracking began) come out as `null`, never `0`: the server
 * gap-fills them with zeroes, and a zero there would read as a measurement.
 */
export function divergingSeries(
  points: readonly ChurnDay[],
  halfHeightPx: number,
  since?: string,
): DivergingSeries {
  const isTracked = (point: ChurnDay) => since === undefined || point.day >= since;
  const joined = points.map((point) => (isTracked(point) ? point.joined : 0));
  const left = points.map((point) => (isTracked(point) ? point.left : 0));
  const max = Math.max(0, ...joined, ...left);
  // One scale for both directions, so the two are comparable.
  const bars = scaleBars([...joined, ...left, max], halfHeightPx);
  const up = bars.slice(0, points.length);
  const down = bars.slice(points.length, points.length * 2);

  return {
    max,
    columns: points.map((point, index) => ({
      day: point.day,
      joined: isTracked(point) ? point.joined : null,
      left: isTracked(point) ? point.left : null,
      upPx: up[index] ?? 0,
      downPx: down[index] ?? 0,
    })),
  };
}

export type CardStatus = 'loading' | 'error' | 'empty' | 'ready';

/**
 * What a card shows. `loading` only while there is nothing to draw yet — a
 * refetch that keeps the previous rows stays `ready`, so changing the range does
 * not flash a skeleton. `empty` only once a query has *returned* no rows; an
 * error is an error even if stale rows exist.
 */
export function cardStatus(query: { isPending: boolean; isError: boolean }, hasRows: boolean): CardStatus {
  if (query.isError) return 'error';
  if (query.isPending) return 'loading';
  return hasRows ? 'ready' : 'empty';
}

/** True when a churn series has nothing to draw: every tracked day is zero in both directions. */
export function churnIsEmpty(points: readonly ChurnDay[], since?: string): boolean {
  return points.every(
    (point) => (since !== undefined && point.day < since) || (point.joined === 0 && point.left === 0),
  );
}
