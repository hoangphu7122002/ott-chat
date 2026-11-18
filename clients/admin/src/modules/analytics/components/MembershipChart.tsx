import { divergingSeries, formatUtcDay } from '@admin/modules/analytics/model';
import type { ChurnDay } from '@admin/modules/analytics/model';
import { INTL_LOCALE, useI18n } from '@admin/shared/i18n';

export interface MembershipChartProps {
  readonly points: readonly ChurnDay[];
  readonly title: string;
  /** First UTC day tracking covers, when known. Earlier days draw as "not counted", never as 0. */
  readonly since?: string | undefined;
}

/** Height of each half (above / below the zero line) in px, and of a value label row. */
const HALF_PX = 72;
const LABEL_PX = 14;
/** Up to this many days every bar carries its value; beyond it only the peaks do (no room). */
const LABEL_ALL_MAX_DAYS = 14;

/**
 * Group membership as one diverging bar chart: members who joined rise above the
 * zero line, members who left hang below it, both on ONE linear scale. Plain
 * HTML/CSS like `BarChart` (no viewBox, so nothing scales or overflows), with the
 * same text fallback as the line charts: a native `<details>` table.
 */
export function MembershipChart({ points, title, since }: MembershipChartProps) {
  const { t, locale, formatNumber } = useI18n();
  const intl = INTL_LOCALE[locale];
  const { columns, max } = divergingSeries(points, HALF_PX, since);
  const labelAll = columns.length <= LABEL_ALL_MAX_DAYS;
  const first = columns[0];
  const last = columns.at(-1);
  const joinedTotal = columns.reduce((sum, column) => sum + (column.joined ?? 0), 0);
  const leftTotal = columns.reduce((sum, column) => sum + (column.left ?? 0), 0);

  const shows = (value: number | null) => value !== null && value > 0 && (labelAll || value === max);
  const label = (value: number | null) => (
    <span
      className="block text-center text-micro leading-none font-semibold tabular-nums text-text-primary"
      style={{ height: LABEL_PX }}
    >
      {shows(value) ? formatNumber(value ?? 0) : ''}
    </span>
  );

  return (
    <div className="min-w-0">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[2px] bg-accent" />
          {t('stats.membership.joined')}: {formatNumber(joinedTotal)}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[2px] bg-text-muted" />
          {t('stats.membership.left')}: {formatNumber(leftTotal)}
        </li>
      </ul>

      <div
        role="img"
        aria-label={t('stats.membership.summary', {
          title,
          joined: formatNumber(joinedTotal),
          left: formatNumber(leftTotal),
        })}
        className="relative mt-3"
      >
        <div
          aria-hidden="true"
          className={`grid ${columns.length > 31 ? 'gap-px' : 'gap-0.5'}`}
          style={{ gridTemplateColumns: `repeat(${Math.max(columns.length, 1)}, minmax(0, 1fr))` }}
        >
          {columns.map((column) => (
            <div
              key={column.day}
              title={
                column.joined === null
                  ? `${formatUtcDay(column.day, intl)}: ${t('stats.membership.notCounted')}`
                  : `${formatUtcDay(column.day, intl)}: +${column.joined} / −${column.left ?? 0}`
              }
              className={`min-w-0 ${column.joined === null ? 'bg-surface-hover' : ''}`}
            >
              <div className="flex flex-col items-center justify-end" style={{ height: HALF_PX + LABEL_PX }}>
                {label(column.joined)}
                <span className="block w-full rounded-t-[2px] bg-accent" style={{ height: column.upPx }} />
              </div>
              <div
                className="flex flex-col items-center justify-start"
                style={{ height: HALF_PX + LABEL_PX }}
              >
                <span
                  className="block w-full rounded-b-[2px] bg-text-muted"
                  style={{ height: column.downPx }}
                />
                {label(column.left)}
              </div>
            </div>
          ))}
        </div>
        {/* The zero line, exactly between the halves. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 h-px bg-text-secondary"
          style={{ top: HALF_PX + LABEL_PX }}
        />
      </div>

      <p className="mt-1 flex justify-between text-micro text-text-muted" aria-hidden="true">
        <span>{first === undefined ? '' : formatUtcDay(first.day, intl)}</span>
        <span>{last === undefined ? '' : formatUtcDay(last.day, intl)}</span>
      </p>

      <details className="mt-3 text-xs">
        <summary className="cursor-pointer select-none font-medium text-accent-strong pointer-coarse:flex pointer-coarse:min-h-tap pointer-coarse:items-center">
          {t('stats.table.show')}
        </summary>
        <div className="mt-2 max-h-56 overflow-auto rounded-field border border-hairline">
          <table className="w-full tabular-nums">
            <caption className="sr-only">{t('stats.table.caption', { title })}</caption>
            <thead className="sticky top-0 bg-panel-bg text-text-secondary">
              <tr>
                <th scope="col" className="px-2 py-1 text-left font-medium">
                  {t('stats.table.day')}
                </th>
                <th scope="col" className="px-2 py-1 text-right font-medium">
                  {t('stats.membership.joined')}
                </th>
                <th scope="col" className="px-2 py-1 text-right font-medium">
                  {t('stats.membership.left')}
                </th>
              </tr>
            </thead>
            <tbody>
              {columns.map((column) => (
                <tr key={column.day} className="border-t border-hairline">
                  <th scope="row" className="px-2 py-1 text-left font-normal">
                    {formatUtcDay(column.day, intl)}
                  </th>
                  <td className="px-2 py-1 text-right">
                    {column.joined === null ? '—' : formatNumber(column.joined)}
                  </td>
                  <td className="px-2 py-1 text-right">
                    {column.left === null ? '—' : formatNumber(column.left)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
