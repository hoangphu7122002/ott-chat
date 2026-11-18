import { useState } from 'react';
import {
  BarChart,
  ChartCard,
  ChartDataTable,
  LineChart,
  RangePicker,
  RankedList,
  StatTile,
} from '@admin/modules/analytics/components';
import {
  useByKindQuery,
  useDauQuery,
  useMembershipChurnQuery,
  useMessagesPerDayQuery,
  useReactionsQuery,
  useRegistrationsPerDayQuery,
  useTopGroupsQuery,
} from '@admin/modules/analytics/hooks/useStatistics';
import {
  CONTENT_KIND_LABEL_KEYS,
  STATISTICS_WINDOW_DAYS,
  describeReactionCode,
  averageOf,
  formatUtcDay,
  peakOf,
  perDay,
  ratio,
  totalOf,
  utcDayRange,
} from '@admin/modules/analytics/model';
import type { DailySeries, StatisticsWindow } from '@admin/modules/analytics/model';
import type { BarChartCategory } from '@admin/modules/analytics/components';
import { INTL_LOCALE, useI18n } from '@admin/shared/i18n';

/**
 * The system dashboard (D-125, FR-6): the six figures from `/analytics/*`, now
 * admin-only. Charts and tiles are copied from clients/web's analytics module;
 * that duplication is accepted for now (the admin app never imports from
 * clients/web), and moves to a shared package if a third client needs them.
 */
export function DashboardPage() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);

  const messagesPerDay = useMessagesPerDayQuery(days);
  const dau = useDauQuery(days);
  const byKind = useByKindQuery(days);
  const reactions = useReactionsQuery(days);
  const topGroups = useTopGroupsQuery(days);
  const registrations = useRegistrationsPerDayQuery(days);
  const churn = useMembershipChurnQuery(days);

  const intlLocale = INTL_LOCALE[locale];
  const windowDays = utcDayRange(days);
  const windowFrom = windowDays[0];
  const windowTo = windowDays.at(-1);

  const kinds: readonly BarChartCategory[] = (byKind.data?.kinds ?? []).map((kind) => ({
    id: kind.kind,
    // The wire vocabulary is not English. `text`/`image`/`video`/`document`/
    // `reaction` used to render raw beside fully translated headings.
    label: t(CONTENT_KIND_LABEL_KEYS[kind.kind]),
    count: kind.count,
  }));

  const reactionCodes: readonly BarChartCategory[] = (reactions.data?.reactions ?? []).map((reaction) => {
    const described = describeReactionCode(reaction.code);
    return {
      id: reaction.code,
      label: described.key === undefined ? described.fallback : t(described.key),
      title: described.key === undefined ? t('stats.unknownCode', { code: reaction.code }) : reaction.code,
      unknown: !described.isKnown,
      count: reaction.count,
    };
  });
  const anyUnknownCode = reactionCodes.some((category) => category.unknown === true);

  return (
    <div className="pb-4">
      <h1 className="mb-4 text-lg font-semibold">{t('dashboard.title')}</h1>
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

      <section aria-label={t('stats.kpi.landmark')} className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile
          label={t('stats.tile.messages')}
          value={totalOf(messagesPerDay.data?.points ?? [])}
          previous={previousTotal(messagesPerDay.data)}
          days={days}
          isLoading={messagesPerDay.isPending}
          isError={messagesPerDay.isError}
        />
        <StatTile
          label={t('stats.tile.avgMessages')}
          value={perDay(totalOf(messagesPerDay.data?.points ?? []), days)}
          previous={
            messagesPerDay.data === undefined
              ? undefined
              : perDay(totalOf(messagesPerDay.data.previous), days)
          }
          digits={1}
          days={days}
          isLoading={messagesPerDay.isPending}
          isError={messagesPerDay.isError}
        />
        <StatTile
          label={t('stats.tile.activePeak')}
          value={peakOf(dau.data?.points ?? [])?.count ?? 0}
          previous={dau.data === undefined ? undefined : (peakOf(dau.data.previous)?.count ?? 0)}
          days={days}
          isLoading={dau.isPending}
          isError={dau.isError}
        />
        <StatTile
          label={t('stats.tile.avgActive')}
          value={averageOf(dau.data?.points ?? [])}
          previous={dau.data === undefined ? undefined : averageOf(dau.data.previous)}
          digits={1}
          days={days}
          isLoading={dau.isPending}
          isError={dau.isError}
        />
        <StatTile
          label={t('stats.tile.registrations')}
          value={totalOf(registrations.data?.points ?? [])}
          previous={previousTotal(registrations.data)}
          days={days}
          isLoading={registrations.isPending}
          isError={registrations.isError}
        />
        <StatTile
          label={t('stats.tile.perActive')}
          value={ratio(
            perDay(totalOf(messagesPerDay.data?.points ?? []), days),
            averageOf(dau.data?.points ?? []),
          )}
          previous={
            messagesPerDay.data === undefined || dau.data === undefined
              ? undefined
              : ratio(perDay(totalOf(messagesPerDay.data.previous), days), averageOf(dau.data.previous))
          }
          digits={1}
          days={days}
          isLoading={messagesPerDay.isPending || dau.isPending}
          isError={messagesPerDay.isError || dau.isError}
        />
      </section>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <ChartCard
          title={t('stats.messagesPerDay')}
          isLoading={messagesPerDay.isPending}
          isError={messagesPerDay.isError}
          isEmpty={(messagesPerDay.data?.points.length ?? 0) === 0}
        >
          <LineChart points={messagesPerDay.data?.points ?? []} title={t('stats.messagesPerDay')} />
          <ChartDataTable
            title={t('stats.messagesPerDay')}
            points={messagesPerDay.data?.points ?? []}
            previous={messagesPerDay.data?.previous}
          />
        </ChartCard>

        <ChartCard
          title={t('stats.dau')}
          isLoading={dau.isPending}
          isError={dau.isError}
          isEmpty={(dau.data?.points.length ?? 0) === 0}
        >
          <LineChart points={dau.data?.points ?? []} title={t('stats.dau')} />
          <ChartDataTable
            title={t('stats.dau')}
            points={dau.data?.points ?? []}
            previous={dau.data?.previous}
          />
        </ChartCard>

        <ChartCard
          title={t('stats.registrations')}
          isLoading={registrations.isPending}
          isError={registrations.isError}
          isEmpty={(registrations.data?.points.length ?? 0) === 0}
        >
          <LineChart points={registrations.data?.points ?? []} title={t('stats.registrations')} />
          <ChartDataTable
            title={t('stats.registrations')}
            points={registrations.data?.points ?? []}
            previous={registrations.data?.previous}
          />
        </ChartCard>
        <ChartCard
          title={t('stats.membersJoined')}
          isLoading={churn.isPending}
          isError={churn.isError}
          isEmpty={totalOf(churn.data?.joined ?? []) === 0}
          emptyMessage={t('stats.churnEmpty')}
          footnote={t('stats.churnNote')}
        >
          <LineChart points={churn.data?.joined ?? []} title={t('stats.membersJoined')} />
          <ChartDataTable title={t('stats.membersJoined')} points={churn.data?.joined ?? []} />
        </ChartCard>
        <ChartCard
          title={t('stats.membersLeft')}
          isLoading={churn.isPending}
          isError={churn.isError}
          isEmpty={totalOf(churn.data?.left ?? []) === 0}
          emptyMessage={t('stats.churnEmpty')}
        >
          <LineChart points={churn.data?.left ?? []} title={t('stats.membersLeft')} />
          <ChartDataTable title={t('stats.membersLeft')} points={churn.data?.left ?? []} />
        </ChartCard>
        <ChartCard
          title={t('stats.byKind')}
          isLoading={byKind.isPending}
          isError={byKind.isError}
          isEmpty={kinds.length === 0}
        >
          <BarChart categories={kinds} />
        </ChartCard>
        <ChartCard
          title={t('stats.reactions')}
          isLoading={reactions.isPending}
          isError={reactions.isError}
          isEmpty={reactionCodes.length === 0}
          // Only when there is one to explain. The note is about how the chart
          // is drawing something, not about the data, and a permanent footnote
          // under a chart of `Like`/`Love`/`Haha` would be noise.
          footnote={anyUnknownCode ? t('stats.unknownCodesNote') : undefined}
        >
          <BarChart categories={reactionCodes} />
        </ChartCard>
        <ChartCard
          title={t('stats.topGroups')}
          isLoading={topGroups.isPending}
          isError={topGroups.isError}
          isEmpty={(topGroups.data?.groups.length ?? 0) === 0}
          // T2 (#59) writes analytics.daily_conversation_activity from deploy
          // time forward and cannot backfill. T27 measured the real endpoint:
          // release #8's conversation tracking HAS deployed, so the old wording
          // ("starts counting once … deploys") blamed a release that is live
          // and told a reader to wait for nothing. An empty window is an empty
          // window.
          emptyMessage={t('stats.topGroupsEmpty')}
        >
          <RankedList
            items={(topGroups.data?.groups ?? []).map((group) => ({
              id: group.conversationId,
              label: group.name,
              count: group.messageCount,
            }))}
          />
        </ChartCard>
      </div>
    </div>
  );
}

/**
 * The comparison figure, or `undefined` while the request is still out.
 *
 * Distinguishing "not loaded" from "the previous window really was zero"
 * matters: the first must print nothing, and the second is a genuine `+16`.
 */
function previousTotal(series: DailySeries | undefined): number | undefined {
  return series === undefined ? undefined : totalOf(series.previous);
}
