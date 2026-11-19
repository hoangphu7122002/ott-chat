import { useState } from 'react';
import {
  BarChart,
  ChartCard,
  HourChart,
  InsightTile,
  LineChart,
  RangePicker,
  ShareList,
  StatTile,
} from '@web/modules/analytics/components';
import { STATISTICS_WINDOW_DAYS, useMyActivityQuery } from '@web/modules/analytics/hooks/useStatistics';
import type { StatisticsWindow } from '@web/modules/analytics/hooks/useStatistics';
import {
  CONTENT_KIND_LABEL_KEYS,
  averagePerActiveDay,
  bestStreak,
  busiestHour,
  clockTime,
  busiestWeekday,
  byteSize,
  currentStreak,
  formatUtcDay,
  kindShares,
  sentShare,
  shiftHours,
  utcDayRange,
  weekdayTotals,
} from '@web/modules/analytics/model';
import type { BarChartCategory } from '@web/modules/analytics/components';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';
import { Button, ChartCardSkeleton, SectionTitle, SkeletonGroup, StatTileSkeleton } from '@web/shared/ui';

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
// Cards in a row stretch to the tallest one, and a lone last card takes the full
// row, so sparse data (one bar, one spike) leaves no holes in the grid.
const CHART_GRID =
  'grid grid-cols-1 gap-4 @3xl:grid-cols-2 @3xl:[&>:last-child:nth-child(odd)]:col-span-2';

export function MyActivityPage() {
  const { t, locale, formatNumber } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);

  const myActivity = useMyActivityQuery(days);

  const intlLocale = INTL_LOCALE[locale];
  const windowDays = utcDayRange(days);
  const windowFrom = windowDays[0];
  const windowTo = windowDays.at(-1);

  const updatedAt = clockTime(myActivity.dataUpdatedAt, intlLocale);

  const totals = myActivity.data?.totals;
  const isEmpty =
    !myActivity.isPending &&
    !myActivity.isError &&
    totals !== undefined &&
    totals.messagesSent === 0 &&
    totals.reactionsGiven === 0 &&
    totals.activeDays === 0;

  const messagesPerDay = myActivity.data?.messagesPerDay ?? [];
  const shares = kindShares(myActivity.data?.kinds ?? []);
  const kindRows = shares.map((share) => ({
    id: share.kind,
    label: t(CONTENT_KIND_LABEL_KEYS[share.kind]),
    count: formatNumber(share.count),
    percent: share.percent,
  }));

  const weekdayFormat = new Intl.DateTimeFormat(intlLocale, { weekday: 'short', timeZone: 'UTC' });
  const weekdayLongFormat = new Intl.DateTimeFormat(intlLocale, { weekday: 'long', timeZone: 'UTC' });
  // 2024-01-01 is a Monday: index 0 = Monday.
  const weekdayDate = (index: number) => new Date(Date.UTC(2024, 0, 1 + index));
  const perWeekday = weekdayTotals(messagesPerDay);
  const weekdays: readonly BarChartCategory[] = perWeekday.map((count, index) => ({
    id: String(index),
    label: weekdayFormat.format(weekdayDate(index)),
    title: weekdayLongFormat.format(weekdayDate(index)),
    count,
  }));
  const busiest = busiestWeekday(perWeekday);
  const weekdaySummary =
    busiest === undefined
      ? undefined
      : t('stats.me.weekdaySummary', {
          title: t('stats.me.byWeekday'),
          day: weekdayLongFormat.format(weekdayDate(busiest)),
          count: formatNumber(perWeekday[busiest] ?? 0),
        });

  // D-150 — hours are bucketed in UTC by the server; shown in the reader's local
  // time, the zone's offset rounded to a whole hour (see `shiftHours`).
  const localHours = shiftHours(myActivity.data?.hourOfDayUtc ?? [], -new Date().getTimezoneOffset());
  const peakHour = busiestHour(localHours);
  const hourFootnote = [
    peakHour === undefined
      ? undefined
      : t('stats.me.hourSummary', {
          from: `${String(peakHour).padStart(2, '0')}:00`,
          to: `${String(peakHour).padStart(2, '0')}:59`,
          count: formatNumber(localHours[peakHour] ?? 0),
        }),
    t('stats.me.hourLocalNote'),
  ]
    .filter((part): part is string => part !== undefined)
    .join(' ');

  const sent = totals?.messagesSent ?? 0;
  const received = myActivity.data?.messagesReceived ?? 0;
  const share = sentShare(sent, received);
  const balanceRows =
    share === undefined
      ? []
      : [
          { id: 'sent', label: t('stats.me.balance.sent'), count: formatNumber(sent), percent: share },
          {
            id: 'received',
            label: t('stats.me.balance.received'),
            count: formatNumber(received),
            percent: 100 - share,
          },
        ];

  const topRows = (myActivity.data?.topConversations ?? []).map((conversation) => ({
    id: conversation.conversationId,
    label:
      conversation.name ?? t(conversation.kind === 'direct' ? 'stats.me.top.direct' : 'stats.me.top.unnamed'),
    count: formatNumber(conversation.messageCount),
    percent: sent === 0 ? 0 : Math.min(100, Math.round((conversation.messageCount / sent) * 100)),
  }));

  const engagement = myActivity.data?.engagement;
  const formatBytes = (bytes: number) => {
    const size = byteSize(bytes);
    return `${formatNumber(size.value)} ${size.unit}`;
  };
  const busiestMediaDay = (myActivity.data?.mediaBytesPerDay ?? []).reduce(
    (best, point) => (point.count > best ? point.count : best),
    0,
  );

  const average = averagePerActiveDay(totals?.messagesSent ?? 0, totals?.activeDays ?? 0);
  const previousData = myActivity.data?.previous;
  const previousAverage =
    previousData === undefined
      ? undefined
      : averagePerActiveDay(previousData.messagesSent, previousData.activeDays);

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

      {/* BUG-011: when the figures were read, and a way to read them again, so a
          stale cache and a lagging consumer can be told apart. */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-text-secondary">
          {updatedAt !== '' && t('stats.updatedAt', { time: updatedAt })}
        </p>
        <Button variant="secondary" loading={myActivity.isFetching} onClick={() => void myActivity.refetch()}>
          {t('stats.refresh')}
        </Button>
      </div>

      {myActivity.isError && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t('chart.loadFailed')}
        </p>
      )}

      {isEmpty && (
        <div className="mt-6 rounded-panel border border-hairline bg-panel-bg p-6 text-center">
          <p className="text-sm font-semibold text-text-primary">{t('stats.me.empty')}</p>
          <p className="mt-1 text-sm text-text-secondary">{t('stats.me.emptyHint')}</p>
        </div>
      )}

      {/* Loading: the three tiles and two cards at their real size, so the first
          answer lands without anything moving (it used to show `—` and a line of
          text per card, then grow). One spoken status for the whole block. */}
      {myActivity.isPending && (
        <SkeletonGroup label={t('chart.loading')}>
          <div className={`mt-6 ${TILE_GRID}`}>
            <StatTileSkeleton />
            <StatTileSkeleton />
            <StatTileSkeleton />
            <StatTileSkeleton />
            <StatTileSkeleton />
            <StatTileSkeleton />
          </div>
          <div className={`mt-6 ${CHART_GRID}`}>
            <ChartCardSkeleton />
            <ChartCardSkeleton />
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
              <InsightTile
                label={t('stats.me.tile.avg')}
                value={average === undefined ? '—' : formatNumber(average)}
                hint={
                  previousAverage === undefined
                    ? t('stats.vsPrevious', { days })
                    : `${t('stats.me.avgBefore', { value: formatNumber(previousAverage) })}`
                }
              />
              <InsightTile
                label={t('stats.me.tile.streak')}
                value={formatNumber(currentStreak(messagesPerDay))}
                hint={`${t('stats.me.streakUnit')}, ${t('stats.me.streakScope')}`}
              />
              <InsightTile
                label={t('stats.me.tile.bestStreak')}
                value={formatNumber(bestStreak(messagesPerDay))}
                hint={`${t('stats.me.streakUnit')}, ${t('stats.me.streakScope')}`}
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
                title={t('stats.me.byWeekday')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={busiest === undefined}
                footnote={weekdaySummary}
              >
                <BarChart categories={weekdays} />
              </ChartCard>

              <ChartCard
                title={t('stats.me.kindMix')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={kindRows.length === 0}
              >
                <ShareList rows={kindRows} />
              </ChartCard>

              <ChartCard
                title={t('stats.me.byHour')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={peakHour === undefined}
                emptyMessage={t('stats.me.hourEmpty')}
                footnote={hourFootnote}
              >
                <HourChart hours={localHours} />
              </ChartCard>
            </div>
          </section>

          <section aria-labelledby="stats-conversations" className="mt-6">
            <SectionTitle as="h2" id="stats-conversations">
              {t('stats.section.conversations')}
            </SectionTitle>
            <div className={CHART_GRID}>
              <ChartCard
                title={t('stats.me.balance')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={balanceRows.length === 0}
                emptyMessage={t('stats.me.balanceEmpty')}
                footnote={t('stats.me.balanceNote')}
              >
                <ShareList rows={balanceRows} />
              </ChartCard>

              <ChartCard
                title={t('stats.me.receivedPerDay')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={received === 0}
                emptyMessage={t('stats.me.balanceEmpty')}
              >
                <LineChart
                  points={myActivity.data?.receivedPerDay ?? []}
                  title={t('stats.me.receivedPerDay')}
                />
              </ChartCard>

              <ChartCard
                title={t('stats.me.topConversations')}
                isLoading={myActivity.isPending}
                isError={myActivity.isError}
                isEmpty={topRows.length === 0}
                emptyMessage={t('stats.me.topEmpty')}
              >
                <ShareList rows={topRows} />
              </ChartCard>
            </div>
          </section>

          <section aria-labelledby="stats-habits" className="mt-6">
            <SectionTitle as="h2" id="stats-habits">
              {t('stats.section.habits')}
            </SectionTitle>
            <div className={TILE_GRID}>
              <InsightTile
                label={t('stats.me.tile.replies')}
                value={formatNumber(engagement?.repliesSent ?? 0)}
                hint={t('stats.me.tile.repliesHint')}
              />
              <InsightTile
                label={t('stats.me.tile.forwards')}
                value={formatNumber(engagement?.forwardsSent ?? 0)}
                hint={t('stats.me.tile.forwardsHint')}
              />
              <InsightTile
                label={t('stats.me.tile.mentions')}
                value={formatNumber(engagement?.mentionsMade ?? 0)}
                hint={t('stats.me.tile.mentionsHint')}
              />
              <InsightTile
                label={t('stats.me.tile.media')}
                value={formatBytes(engagement?.mediaBytesSent ?? 0)}
                hint={
                  busiestMediaDay === 0
                    ? t('stats.me.tile.mediaNone')
                    : t('stats.me.tile.mediaBusiest', { size: formatBytes(busiestMediaDay) })
                }
              />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
