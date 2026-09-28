import { useState } from 'react';
import {
  BarChart,
  ChartCard,
  LineChart,
  RangePicker,
  RankedList,
  StatTile,
  StatisticsTabs,
} from '@web/modules/analytics/components';
import {
  STATISTICS_WINDOW_DAYS,
  useByKindQuery,
  useDauQuery,
  useMessagesPerDayQuery,
  useReactionsQuery,
  useRegistrationsPerDayQuery,
  useTopGroupsQuery,
} from '@web/modules/analytics/hooks/useStatistics';
import type { StatisticsWindow } from '@web/modules/analytics/hooks/useStatistics';
import {
  CONTENT_KIND_LABEL_KEYS,
  describeReactionCode,
  formatUtcDay,
  peakOf,
  totalOf,
  utcDayRange,
} from '@web/modules/analytics/model';
import type { BarChartCategory } from '@web/modules/analytics/components';
import type { DailySeries } from '@web/modules/analytics/model';
import { INTL_LOCALE, useI18n } from '@web/shared/i18n';

/**
 * The statistics page (FR-6, R8 T4, #61) — admin-facing (D-118:
 * `messages-per-day` is a system-wide total, never a per-user breakdown).
 *
 * ## The order this screen is read in, which is what T28 actually changed
 *
 * It used to be six cards of equal weight in a 770px column on a 1440px
 * screen, every one of them a picture, not one of them carrying a number. So a
 * person had to read every answer off a shape, and two of the shapes were
 * identical.
 *
 * Now, top to bottom:
 *
 * 1. **The window, and the control that changes it.** Everything below is "in
 *    the last N days", so that phrase is stated once, at the top, next to the
 *    thing that changes it — rather than implied by thirty days being the only
 *    view there has ever been.
 * 2. **Three headline figures.** Messages sent, the busiest day for active
 *    people, new sign-ups. Each is the number someone opened this screen to
 *    get, with a direction against the window of the same length before it.
 * 3. **The two line charts the user pointed at**, side by side and first among
 *    the figures, each carrying its own printed scale (see `LineChart`).
 * 4. **The rest**: sign-ups over time, who was most active, what was sent, what
 *    people reacted with.
 *
 * ## Why "busiest day" and not "total active users"
 *
 * DAU cannot be summed. A person active on twenty days is one person, and
 * adding the days up counts them twenty times — the tile would read `480` for
 * a stack with twenty-four accounts on it. `peakOf` is the honest headline for
 * that series, and the label says which day it is.
 *
 * Layout: the shell gives `/statistics` a wider column than the other
 * one-column routes (`ShellLayout`), and the grid below is `items-start` so an
 * empty card does not cost a full card of height.
 */
export function StatisticsPage() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);

  const messagesPerDay = useMessagesPerDayQuery(days);
  const dau = useDauQuery(days);
  const byKind = useByKindQuery(days);
  const reactions = useReactionsQuery(days);
  const topGroups = useTopGroupsQuery(days);
  const registrations = useRegistrationsPerDayQuery(days);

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

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile
          label={t('stats.tile.messages')}
          value={totalOf(messagesPerDay.data?.points ?? [])}
          previous={previousTotal(messagesPerDay.data)}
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
          label={t('stats.tile.registrations')}
          value={totalOf(registrations.data?.points ?? [])}
          previous={previousTotal(registrations.data)}
          days={days}
          isLoading={registrations.isPending}
          isError={registrations.isError}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
        <ChartCard
          title={t('stats.messagesPerDay')}
          isLoading={messagesPerDay.isPending}
          isError={messagesPerDay.isError}
          isEmpty={(messagesPerDay.data?.points.length ?? 0) === 0}
        >
          <LineChart points={messagesPerDay.data?.points ?? []} title={t('stats.messagesPerDay')} />
        </ChartCard>

        <ChartCard
          title={t('stats.dau')}
          isLoading={dau.isPending}
          isError={dau.isError}
          isEmpty={(dau.data?.points.length ?? 0) === 0}
        >
          <LineChart points={dau.data?.points ?? []} title={t('stats.dau')} />
        </ChartCard>

        <ChartCard
          title={t('stats.registrations')}
          isLoading={registrations.isPending}
          isError={registrations.isError}
          isEmpty={(registrations.data?.points.length ?? 0) === 0}
        >
          <LineChart points={registrations.data?.points ?? []} title={t('stats.registrations')} />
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
