import { useState } from 'react';
import { BarChart, ChartCard, LineChart, RangePicker, StatTile } from '@web/modules/analytics/components';
import { STATISTICS_WINDOW_DAYS, useMyActivityQuery } from '@web/modules/analytics/hooks/useStatistics';
import type { StatisticsWindow } from '@web/modules/analytics/hooks/useStatistics';
import { CONTENT_KIND_LABEL_KEYS, formatUtcDay, utcDayRange } from '@web/modules/analytics/model';
import type { BarChartCategory } from '@web/modules/analytics/components';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';
import { ChartCardSkeleton, SectionTitle, SkeletonGroup, StatTileSkeleton } from '@web/shared/ui';

/**
 * `/statistics` (D-124, D-125) — the caller's own activity, the only figures the
 * user web shows. System-wide figures live in the admin app.
 *
 * **Not admin-facing, and never can be**: `AnalyticsService.getMyActivity`
 * takes no `userId` — the route answers the verified caller's own rows and
 * nobody else's (D-124) — so there is no prop or parameter through which this
 * screen could be pointed at another person's figures.
 *
 * Three states:
 *
 * - **Loading**: skeleton tiles and cards at their real size — never a zero,
 *   which would read as "no activity" while the answer just has not arrived.
 *   (`StatTile`/`ChartCard` still refuse to claim a value while `isLoading`;
 *   this page simply does not mount them until there is an answer.)
 * - **Empty**: once loaded, when every figure is genuinely zero, the tiles and
 *   charts are replaced by one sentence (`stats.me.empty`) rather than three
 *   flat cards and two blank pictures.
 * - **Error**: the query failed; every tile and card says so (`chart.loadFailed`).
 */
const TILE_GRID = 'grid grid-cols-1 gap-3 @xl:grid-cols-3 @xl:gap-4';
const CHART_GRID = 'grid grid-cols-1 items-start gap-4 @3xl:grid-cols-2';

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
    // The pane's own width decides the grids (container queries, not the
    // viewport): tiles go three across from 36rem, charts two across from 48rem.
    // Headings run h1 (the shell's page title) → h2 (Overview, Trends) → h3 (a tile or
    // a chart), so none is skipped.
    <div className="@container pb-4">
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

      {/* Loading: the three tiles and two cards at their real size, so the first
          answer lands without anything moving (it used to show `—` and a line of
          text per card, then grow). One spoken status for the whole block. */}
      {myActivity.isPending && (
        <SkeletonGroup label={t('chart.loading')}>
          <div className={`mt-6 ${TILE_GRID}`}>
            <StatTileSkeleton />
            <StatTileSkeleton />
            <StatTileSkeleton />
          </div>
          <div className={`mt-6 ${CHART_GRID}`}>
            <ChartCardSkeleton />
            <ChartCardSkeleton />
          </div>
        </SkeletonGroup>
      )}

      {!myActivity.isPending && !myActivity.isError && !isEmpty && (
        <>
          <section aria-labelledby="stats-overview" className="mt-6">
            <SectionTitle as="h2" id="stats-overview">
              {t('stats.section.overview')}
            </SectionTitle>
            <div className={TILE_GRID}>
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
          </section>

          <section aria-labelledby="stats-trends" className="mt-6">
            <SectionTitle as="h2" id="stats-trends">
              {t('stats.section.trends')}
            </SectionTitle>
            <div className={CHART_GRID}>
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
          </section>
        </>
      )}
    </div>
  );
}
