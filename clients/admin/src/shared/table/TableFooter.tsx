import { useI18n } from '@admin/shared/i18n';
import { describeCount } from './count';

export interface TableFooterProps {
  readonly shown: number;
  readonly loaded: number;
  readonly filtered: boolean;
  /** The server has another page. */
  readonly hasMore: boolean;
  /** Sorting reorders only what is loaded; say so while more can still arrive. */
  readonly sorted: boolean;
  readonly isFetchingMore: boolean;
  readonly fetchMoreFailed: boolean;
  readonly onLoadMore: () => void;
  readonly labels: {
    readonly loadMore: string;
    readonly loadingMore: string;
    readonly loadMoreFailed: string;
  };
}

/** Row count, the sort caveat, and "Load more" — the strip under every list. */
export function TableFooter({
  shown,
  loaded,
  filtered,
  hasMore,
  sorted,
  isFetchingMore,
  fetchMoreFailed,
  onLoadMore,
  labels,
}: TableFooterProps) {
  const { t, formatNumber } = useI18n();
  const count = describeCount(shown, loaded, hasMore, filtered, formatNumber);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-3 py-2">
      <div className="text-xs text-text-secondary">
        <p aria-live="polite">{t(count.key, count.vars)}</p>
        {sorted && hasMore && <p className="text-text-muted">{t('table.sortLoadedOnly')}</p>}
      </div>
      <div className="flex items-center gap-3">
        {fetchMoreFailed && (
          <p role="alert" className="text-xs text-danger">
            {labels.loadMoreFailed}
          </p>
        )}
        {hasMore && (
          <button
            type="button"
            disabled={isFetchingMore}
            onClick={onLoadMore}
            className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
          >
            {isFetchingMore ? labels.loadingMore : labels.loadMore}
          </button>
        )}
      </div>
    </div>
  );
}
