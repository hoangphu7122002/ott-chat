import { linePath } from '@web/modules/analytics/model';
import { useI18n } from '@web/shared/i18n';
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
  const { t } = useI18n();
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
        aria-label={t('chart.lineLabel')}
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
        // The days stay as the API's own `YYYY-MM-DD`, in both languages and
        // explicitly marked UTC. An `Intl` short date here would read `09/26`
        // in English and `26/09` in Vietnamese for the same day — two dates,
        // not one translated — and the point of the caption is to say exactly
        // which window the line covers.
        <p className="mt-2 text-xs text-text-muted">{t('chart.range', { from: first.day, to: last.day })}</p>
      )}
    </div>
  );
}
