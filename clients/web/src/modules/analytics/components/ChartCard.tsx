import type { ReactNode } from 'react';
import { useI18n } from '@web/shared/i18n';

export interface ChartCardProps {
  title: string;
  isLoading: boolean;
  isError: boolean;
  isEmpty: boolean;
  /** What "no data" means for this particular figure — `top-groups` says why (T2 cannot backfill), the rest don't need to. */
  emptyMessage?: string;
  children: ReactNode;
}

/**
 * The one place loading/error/empty is decided, so it is decided once rather
 * than in six components (mirrors why `chat/model/merge` exists once). "An
 * empty chart says so rather than drawing an axis with nothing on it" (#61,
 * Done when) — `isEmpty` is on the caller because "no data" means something
 * different for `top-groups` (T2 hasn't backfilled yet) than for a day-series
 * that came back all zero, which is real data and renders normally.
 */
export function ChartCard({ title, isLoading, isError, isEmpty, emptyMessage, children }: ChartCardProps) {
  const { t } = useI18n();

  return (
    <section className="min-w-0 rounded-panel border border-hairline bg-panel-bg p-4">
      <h3 className="ellipsis text-sm font-semibold text-text-primary">{title}</h3>

      {isLoading && <p className="mt-4 text-sm text-text-secondary">{t('chart.loading')}</p>}

      {!isLoading && isError && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t('chart.loadFailed')}
        </p>
      )}

      {!isLoading && !isError && isEmpty && (
        <p className="mt-4 text-sm text-text-muted">{emptyMessage ?? t('chart.empty')}</p>
      )}

      {!isLoading && !isError && !isEmpty && <div className="mt-4">{children}</div>}
    </section>
  );
}
