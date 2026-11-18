import type { ReactNode } from 'react';
import { formatUtcDay } from '@admin/modules/analytics/model';
import type { CardStatus } from '@admin/modules/analytics/model';
import { INTL_LOCALE, useI18n } from '@admin/shared/i18n';

export interface ChartCardProps {
  title: string;
  /** Decided once, by `model/cardStatus`: loading (first load only) · error · empty · ready. */
  status: CardStatus;
  /** Retry for the error state — the query's `refetch`. */
  onRetry?: () => void;
  /** What produces data for this figure, said under the empty message. */
  emptyHint?: string;
  /** First UTC day this figure has been counted, when known: "No data yet. Counting since 3 Nov". */
  since?: string | undefined;
  /** A sentence under the figure explaining something about how it is drawn, not about the data. */
  footnote?: string | undefined;
  children: ReactNode;
}

/**
 * The one place loading/error/empty is decided, so it is decided once.
 *
 * The frame keeps a minimum height in every state, so an empty or loading card
 * stays roughly as tall as a populated one and the grid row does not collapse
 * or jump. The grid stretches cards to the row height (`h-full`), so cards in
 * one row are always equal; the footnote sits at the bottom.
 */
export function ChartCard({ title, status, onRetry, emptyHint, since, footnote, children }: ChartCardProps) {
  const { t, locale } = useI18n();

  return (
    <section className="flex h-full min-h-60 min-w-0 flex-col rounded-panel border border-hairline bg-panel-bg p-4">
      <h3 className="ellipsis text-sm font-semibold text-text-primary">{title}</h3>

      {status === 'loading' && (
        <div role="status" aria-label={t('chart.loading')} className="mt-4 flex flex-1 flex-col gap-3">
          <div className="h-3 w-1/3 animate-pulse rounded-field bg-surface-hover motion-reduce:animate-none" />
          <div className="min-h-24 flex-1 animate-pulse rounded-field bg-surface-hover motion-reduce:animate-none" />
        </div>
      )}

      {status === 'error' && (
        <div role="alert" className="mt-4 flex flex-1 flex-col items-start justify-center gap-3">
          <p className="text-sm text-danger">{t('chart.loadFailed')}</p>
          {onRetry !== undefined && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-field border border-hairline px-3 py-1.5 text-sm font-medium text-accent-strong hover:bg-surface-hover pointer-coarse:min-h-tap"
            >
              {t('chart.retry')}
            </button>
          )}
        </div>
      )}

      {status === 'empty' && (
        <div className="mt-4 flex flex-1 flex-col justify-center gap-1 text-sm">
          <p className="text-text-secondary">
            {since === undefined
              ? t('chart.empty')
              : t('chart.emptySince', { date: formatUtcDay(since, INTL_LOCALE[locale], true) })}
          </p>
          {emptyHint !== undefined && <p className="text-text-muted">{emptyHint}</p>}
        </div>
      )}

      {status === 'ready' && (
        <>
          <div className="mt-4 flex-1">{children}</div>
          {footnote !== undefined && <p className="mt-3 text-micro text-text-muted">{footnote}</p>}
        </>
      )}
    </section>
  );
}
