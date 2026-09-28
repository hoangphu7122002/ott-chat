import { useState } from 'react';
import {
  BarChart,
  ChartCard,
  LineChart,
  RangePicker,
  StatTile,
  StatisticsTabs,
} from '@web/modules/analytics/components';
import { STATISTICS_WINDOW_DAYS, useMyActivityQuery } from '@web/modules/analytics/hooks/useStatistics';
import type { StatisticsWindow } from '@web/modules/analytics/hooks/useStatistics';
import { CONTENT_KIND_LABEL_KEYS, formatUtcDay, utcDayRange } from '@web/modules/analytics/model';
import type { BarChartCategory } from '@web/modules/analytics/components';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';

/**
 * `/statistics/me` (D-124, release #12 W1) — the caller's own activity, beside
 * `/statistics`'s system-wide figures (`StatisticsTabs` sits above both).
 *
 * **Not admin-facing, and never can be**: `AnalyticsService.getMyActivity`
 * takes no `userId` — the route answers the verified caller's own rows and
 * nobody else's (D-124) — so there is no prop or parameter through which this
 * screen could be pointed at another person's figures.
 *
 * Three states, same as `StatisticsPage`'s own cards:
 *
 * - **Loading**: every tile shows `—`, every chart shows `chart.loading` — never a
 *   zero, which would read as "no activity" while the answer just has not
 *   arrived (`StatTile`/`ChartCard` already refuse to claim a value while
 *   `isLoading`).
 * - **Empty**: once loaded, when every figure is genuinely zero, the tiles and
 *   charts are replaced by one sentence (`stats.me.empty`) rather than three
 *   flat cards and two blank pictures.
 * - **Error**: the query failed; every tile and card says so (`chart.loadFailed`).
 */
export function MyActivityPage() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);

  const myActivity = useMyActivityQuery(days);

  const intlLocale = INTL_LOCALE[locale];
  const windowDays = utcDayRange(days);
  const windowFrom = windowDays[0];
  const windowTo = windowDays.at(-1);

  const totals = myActivity.data?.totals;
  const isEmpty =
    !myActivity.isPending &&
    !myActivity.isError &&
    totals !== undefined &&
    totals.messagesSent === 0 &&
    totals.reactionsGiven === 0 &&
    totals.activeDays === 0;

  const kinds: readonly BarChartCategory[] = (myActivity.data?.kinds ?? []).map((kind) => ({
    id: kind.kind,
    label: t(CONTENT_KIND_LABEL_KEYS[kind.kind]),
    count: kind.count,
  }));

  return (
    <div className="pb-4">
      <StatisticsTabs />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-text-secondary">
          {windowFrom !== undefined &&
            windowTo !== undefined &&
            t('chart.rangeUtc', {
              from: formatUtcDay(windowFrom, intlLocale),
              to: formatUtcDay(windowTo, intlLocale, true),
            })}
        </p>
        <RangePicker value={days} onChange={setDays} />
      </div>

      {myActivity.isError && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t('chart.loadFailed')}
        </p>
      )}

      {isEmpty && <p className="mt-4 text-sm text-text-secondary">{t('stats.me.empty')}</p>}

      {!myActivity.isError && !isEmpty && (
        <>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatTile
              label={t('stats.me.tile.messages')}
              value={totals?.messagesSent ?? 0}
              previous={myActivity.data?.previous.messagesSent}
              days={days}
              isLoading={myActivity.isPending}
              isError={myActivity.isError}
            />
            <StatTile
              label={t('stats.me.tile.reactions')}
              value={totals?.reactionsGiven ?? 0}
              previous={myActivity.data?.previous.reactionsGiven}
              days={days}
              isLoading={myActivity.isPending}
              isError={myActivity.isError}
            />
            <StatTile
              label={t('stats.me.tile.activeDays')}
              value={totals?.activeDays ?? 0}
              previous={myActivity.data?.previous.activeDays}
              days={days}
              isLoading={myActivity.isPending}
              isError={myActivity.isError}
            />
          </div>

          <div className="mt-4 grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <ChartCard
              title={t('stats.me.messagesPerDay')}
              isLoading={myActivity.isPending}
              isError={myActivity.isError}
              isEmpty={(myActivity.data?.messagesPerDay.length ?? 0) === 0}
            >
              <LineChart
                points={myActivity.data?.messagesPerDay ?? []}
                title={t('stats.me.messagesPerDay')}
              />
            </ChartCard>

            <ChartCard
              title={t('stats.me.byKind')}
              isLoading={myActivity.isPending}
              isError={myActivity.isError}
              isEmpty={kinds.length === 0}
            >
              <BarChart categories={kinds} />
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}
