import { proportionalScale } from '@web/modules/analytics/model';
import { useI18n } from '@web/shared/i18n';

export interface HourChartProps {
  /** 24 counts, index = hour of day **as the reader reads a clock** (already shifted to local time). */
  readonly hours: readonly number[];
}

/** Hours that carry a label under their bar; the rest would not fit at 390px. */
const LABELLED_HOURS = new Set([0, 6, 12, 18]);

const pad = (hour: number) => String(hour).padStart(2, '0');

/**
 * Messages by hour of day (D-150). Twenty-four bars are too many for
 * `BarChart`, which prints a count above and a label under every bar: at phone
 * width that is a count wider than its column. Here the bars carry no text and
 * the figure is told three other ways, none of them colour:
 *
 * - an hour label every six hours under the axis (00, 06, 12, 18);
 * - `title` on every bar, for a pointer ("14:00–14:59: 12");
 * - the same sentence as real text in a list, `sr-only`, so a screen reader
 *   walks all twenty-four hours — the bars themselves are `aria-hidden`.
 *
 * A zero is a flat hairline stub, not an absent bar (see `BarChart`).
 */
export function HourChart({ hours }: HourChartProps) {
  const { t, formatNumber } = useI18n();
  const heights = proportionalScale([...hours], 100);

  return (
    <div>
      <ul
        aria-label={t('stats.me.byHour')}
        className="grid h-24 grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-px"
      >
        {hours.map((count, hour) => {
          const range = t('stats.me.hourRange', { from: `${pad(hour)}:00`, to: `${pad(hour)}:59` });
          const label = `${range}: ${formatNumber(count)}`;
          return (
            <li key={hour} title={label} className="flex h-full min-w-0 items-end">
              <span
                aria-hidden="true"
                className={`block w-full rounded-t-[2px] ${count === 0 ? 'bg-hairline' : 'bg-accent'}`}
                style={{ height: `${heights[hour] ?? 0}%`, minHeight: '2px' }}
              />
              <span className="sr-only">{label}</span>
            </li>
          );
        })}
      </ul>
      <div aria-hidden="true" className="mt-1 grid grid-cols-[repeat(24,minmax(0,1fr))] gap-px">
        {hours.map((_, hour) => (
          <span key={hour} className="text-micro leading-none text-text-secondary tabular-nums">
            {LABELLED_HOURS.has(hour) ? pad(hour) : ''}
          </span>
        ))}
      </div>
    </div>
  );
}
