import { BarChart, ChartCard, LineChart, RankedList } from '@web/modules/analytics/components';
import {
  useByKindQuery,
  useDauQuery,
  useMessagesPerDayQuery,
  useReactionsQuery,
  useRegistrationsPerDayQuery,
  useTopGroupsQuery,
} from '@web/modules/analytics/hooks/useStatistics';
import { useI18n } from '@web/shared/i18n';

/**
 * The statistics page (FR-6, R8 T4, #61) — six figures, admin-facing (D-118:
 * `messages-per-day` is a system-wide total, never a per-user breakdown).
 * Thin view: each figure is a query, a `ChartCard` for loading/error/empty,
 * and one of the three hand-rolled chart shapes. No `model/` here beyond
 * what the hooks already applied (`fillGaps`) — this page has no rule of its
 * own to get wrong.
 *
 * Layout: renders into the shell's non-chat column (T1's contract), which already
 * supplies the "Statistics" heading, the gutter, the scroll pane and a `max-w-3xl`
 * cap — full-bleed charts at 1440px read worse than a column. One card per figure
 * below 640px, two above; each `ChartCard` is the card, so this is only the grid.
 */
export function StatisticsPage() {
  const { t } = useI18n();
  const messagesPerDay = useMessagesPerDayQuery();
  const dau = useDauQuery();
  const byKind = useByKindQuery();
  const reactions = useReactionsQuery();
  const topGroups = useTopGroupsQuery();
  const registrations = useRegistrationsPerDayQuery();

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <ChartCard
        title={t('stats.messagesPerDay')}
        isLoading={messagesPerDay.isPending}
        isError={messagesPerDay.isError}
        isEmpty={(messagesPerDay.data?.length ?? 0) === 0}
      >
        <LineChart points={messagesPerDay.data ?? []} />
      </ChartCard>

      <ChartCard
        title={t('stats.dau')}
        isLoading={dau.isPending}
        isError={dau.isError}
        isEmpty={(dau.data?.length ?? 0) === 0}
      >
        <LineChart points={dau.data ?? []} />
      </ChartCard>

      <ChartCard
        title={t('stats.byKind')}
        isLoading={byKind.isPending}
        isError={byKind.isError}
        isEmpty={(byKind.data?.kinds.length ?? 0) === 0}
      >
        <BarChart categories={(byKind.data?.kinds ?? []).map((k) => ({ label: k.kind, count: k.count }))} />
      </ChartCard>

      <ChartCard
        title={t('stats.reactions')}
        isLoading={reactions.isPending}
        isError={reactions.isError}
        isEmpty={(reactions.data?.reactions.length ?? 0) === 0}
      >
        <BarChart
          categories={(reactions.data?.reactions ?? []).map((r) => ({ label: r.code, count: r.count }))}
        />
      </ChartCard>

      <ChartCard
        title={t('stats.topGroups')}
        isLoading={topGroups.isPending}
        isError={topGroups.isError}
        isEmpty={(topGroups.data?.groups.length ?? 0) === 0}
        // T2 (#59) writes analytics.daily_conversation_activity from deploy time
        // forward and cannot backfill — this is the state during a demo if T2
        // lands late (#61, "Watch out").
        // T27 measured the real endpoint: release #8's conversation tracking
        // HAS deployed, so the old wording ("starts counting once … deploys")
        // blamed a release that is live and told a reader to wait for nothing.
        // An empty window is an empty window.
        emptyMessage={t('stats.topGroupsEmpty')}
      >
        <RankedList
          items={(topGroups.data?.groups ?? []).map((g) => ({
            id: g.conversationId,
            label: g.name,
            count: g.messageCount,
          }))}
        />
      </ChartCard>

      <ChartCard
        title={t('stats.registrations')}
        isLoading={registrations.isPending}
        isError={registrations.isError}
        isEmpty={(registrations.data?.length ?? 0) === 0}
      >
        <LineChart points={registrations.data ?? []} />
      </ChartCard>
    </div>
  );
}
