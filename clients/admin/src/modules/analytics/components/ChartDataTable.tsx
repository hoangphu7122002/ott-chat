import { formatUtcDay } from '@admin/modules/analytics/model';
import type { DailyPoint } from '@admin/modules/analytics/model';
import { INTL_LOCALE, useI18n } from '@admin/shared/i18n';

/**
 * The same numbers as the line chart, as a table: the text fallback for anyone
 * the picture does not reach (a screen reader, a keyboard, a printout). A native
 * `<details>`, so it opens and closes with no script and is announced as a
 * disclosure. The previous period sits beside each day, aligned by position.
 */
export function ChartDataTable({
  title,
  points,
  previous,
}: {
  readonly title: string;
  readonly points: readonly DailyPoint[];
  readonly previous?: readonly DailyPoint[] | undefined;
}) {
  const { t, locale, formatNumber } = useI18n();
  const intl = INTL_LOCALE[locale];
  const hasPrevious = previous !== undefined && previous.length === points.length;

  return (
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
                {t('stats.table.value')}
              </th>
              {hasPrevious && (
                <th scope="col" className="px-2 py-1 text-right font-medium">
                  {t('stats.table.previous')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {points.map((point, index) => (
              <tr key={point.day} className="border-t border-hairline">
                <th scope="row" className="px-2 py-1 text-left font-normal">
                  {formatUtcDay(point.day, intl)}
                </th>
                <td className="px-2 py-1 text-right">{formatNumber(point.count)}</td>
                {hasPrevious && (
                  <td className="px-2 py-1 text-right text-text-secondary">
                    {formatNumber(previous[index]?.count ?? 0)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
