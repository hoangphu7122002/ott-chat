import { useId, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  BarChart,
  ChartCard,
  ChartDataTable,
  LineChart,
  MembershipChart,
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
  cardStatus,
  churnIsEmpty,
  describeReactionCode,
  averageOf,
  clockTime,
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

  const queryClient = useQueryClient();
  const fetching = useIsFetching({ queryKey: ['admin', 'statistics'] }) > 0;
  // BUG-011: the oldest figure on the page decides what "updated at" can honestly say.
  const readAt = [messagesPerDay, dau, byKind, reactions, topGroups, registrations, churn].map(
    (query) => query.dataUpdatedAt,
  );
  const updatedAt = clockTime(readAt.every((at) => at > 0) ? Math.min(...readAt) : 0, INTL_LOCALE[locale]);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'statistics'] });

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

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-text-secondary">
          {updatedAt !== '' && t('stats.updatedAt', { time: updatedAt })}
        </p>
        <button
          type="button"
          onClick={refresh}
          disabled={fetching}
          aria-busy={fetching || undefined}
          className="tap-target flex items-center justify-center rounded-field border border-hairline px-3 text-sm font-medium text-text-primary transition-colors hover:bg-surface-hover disabled:opacity-50"
        >
          {t('stats.refresh')}
        </button>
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

      <DashboardSection title={t('stats.section.activity')}>
        <ChartCard
          title={t('stats.messagesPerDay')}
          status={cardStatus(messagesPerDay, (messagesPerDay.data?.points.length ?? 0) > 0)}
          onRetry={() => void messagesPerDay.refetch()}
          emptyHint={t('stats.messagesEmptyHint')}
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
          status={cardStatus(dau, (dau.data?.points.length ?? 0) > 0)}
          onRetry={() => void dau.refetch()}
          emptyHint={t('stats.dauEmptyHint')}
        >
          <LineChart points={dau.data?.points ?? []} title={t('stats.dau')} />
          <ChartDataTable
            title={t('stats.dau')}
            points={dau.data?.points ?? []}
            previous={dau.data?.previous}
          />
        </ChartCard>

        <ChartCard
          title={t('stats.topGroups')}
          status={cardStatus(topGroups, (topGroups.data?.groups.length ?? 0) > 0)}
          onRetry={() => void topGroups.refetch()}
          emptyHint={t('stats.topGroupsEmptyHint')}
        >
          <RankedList
            items={(topGroups.data?.groups ?? []).map((group) => ({
              id: group.conversationId,
              label: group.name,
              count: group.messageCount,
            }))}
          />
        </ChartCard>
      </DashboardSection>

      <DashboardSection title={t('stats.section.people')}>
        <ChartCard
          title={t('stats.registrations')}
          status={cardStatus(registrations, (registrations.data?.points.length ?? 0) > 0)}
          onRetry={() => void registrations.refetch()}
          emptyHint={t('stats.registrationsEmptyHint')}
        >
          <LineChart points={registrations.data?.points ?? []} title={t('stats.registrations')} />
          <ChartDataTable
            title={t('stats.registrations')}
            points={registrations.data?.points ?? []}
            previous={registrations.data?.previous}
          />
        </ChartCard>

        {/* One card for both directions: two cards with the same empty message
            left holes in the grid and said the same thing twice. */}
        <ChartCard
          title={t('stats.membership')}
          status={cardStatus(churn, !churnIsEmpty(churn.data?.points ?? [], CHURN_TRACKING_SINCE))}
          onRetry={() => void churn.refetch()}
          emptyHint={t('stats.membership.emptyHint')}
          since={CHURN_TRACKING_SINCE}
          footnote={t('stats.churnNote')}
        >
          <MembershipChart
            points={churn.data?.points ?? []}
            title={t('stats.membership')}
            since={CHURN_TRACKING_SINCE}
          />
        </ChartCard>
      </DashboardSection>

      <DashboardSection title={t('stats.section.content')}>
        <ChartCard
          title={t('stats.byKind')}
          status={cardStatus(byKind, kinds.length > 0)}
          onRetry={() => void byKind.refetch()}
          emptyHint={t('stats.byKindEmptyHint')}
        >
          {/* A ranked list rather than vertical bars: one kind is ~100x the
              others, and a name beside a number reads at any ratio. */}
          <RankedList
            numbered={false}
            items={[...kinds]
              .sort((x, y) => y.count - x.count)
              .map((kind) => ({ id: kind.id, label: kind.label, count: kind.count }))}
          />
        </ChartCard>
        <ChartCard
          title={t('stats.reactions')}
          status={cardStatus(reactions, reactionCodes.length > 0)}
          onRetry={() => void reactions.refetch()}
          emptyHint={t('stats.reactionsEmptyHint')}
          // Only when there is one to explain. The note is about how the chart
          // is drawing something, not about the data, and a permanent footnote
          // under a chart of `Like`/`Love`/`Haha` would be noise.
          footnote={anyUnknownCode ? t('stats.unknownCodesNote') : undefined}
        >
          <BarChart categories={reactionCodes} />
        </ChartCard>
      </DashboardSection>
    </div>
  );
}

/**
 * When group-churn tracking began (UTC `YYYY-MM-DD`): the day statistics round 2
 * (D-150) was deployed to dev. The API gap-fills every day with zeroes and
 * reports no start date, so the date lives here; days before it draw as "not
 * counted" instead of 0.
 */
const CHURN_TRACKING_SINCE: string | undefined = '2026-11-18';

/** A titled group of cards: a plain auto-fit grid, rows stretch to equal height. */
function DashboardSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-6">
      <h2 id={id} className="mb-3 text-xs font-semibold tracking-wide text-text-secondary uppercase">
        {title}
      </h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">{children}</div>
    </section>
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
