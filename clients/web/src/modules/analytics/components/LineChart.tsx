import { linePath } from '@web/modules/analytics/model';
import type { DailyPoint } from '@web/modules/analytics/model';

const WIDTH = 300;
const HEIGHT = 100;

export interface LineChartProps {
  /** Already gap-filled (`model/fillGaps`, applied by the query hook's `select`) — always exactly N points. */
  points: readonly DailyPoint[];
}

/**
 * FR-6.1, 6.2, 6.6 — messages/day, DAU, registrations/day. Hand-rolled SVG
 * (#61: "argue for a charting library before adding one" — 30 points does
 * not need one). `points` is expected already gap-filled (`model/fillGaps`)
 * by whoever calls this, so the x-axis is never silently missing a day.
 *
 * The axis says **UTC** explicitly — `@analytics/contract/api/statistics`
 * mints `day` as a UTC calendar day, and a chart that implied local time
 * would be quietly wrong by the reader's offset (#61, "Watch out").
 */
export function LineChart({ points }: LineChartProps) {
  const d = linePath(
    points.map((p) => p.count),
    WIDTH,
    HEIGHT,
  );
  const first = points[0];
  const last = points.at(-1);

  return (
    <div className="min-w-0">
      <svg
        viewBox={`-2 -2 ${WIDTH + 4} ${HEIGHT + 4}`}
        className="h-28 w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label="line chart"
      >
        <path
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          className="text-accent"
        />
      </svg>
      {first && last && (
        <p className="mt-2 text-xs text-text-muted">
          {first.day} – {last.day} (UTC)
        </p>
      )}
    </div>
  );
}
