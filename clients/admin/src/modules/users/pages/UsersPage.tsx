import { useMemo, useState } from 'react';
import { RangePicker } from '@admin/modules/analytics/components';
import { useUsersQuery } from '@admin/modules/analytics/hooks/useStatistics';
import { STATISTICS_WINDOW_DAYS } from '@admin/modules/analytics/model';
import type { StatisticsWindow } from '@admin/modules/analytics/model';
import { flattenPages, userLabel } from '@admin/modules/users/model/pages';
import { USERS_PARAM, hasUserFilters, parseUsersView, viewUsers } from '@admin/modules/users/model/view';
import type { UserSortKey } from '@admin/modules/users/model/view';
import { useI18n } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { TableFooter } from '@admin/shared/table/TableFooter';
import { formatSort } from '@admin/shared/table/sort';
import { EmptyState } from '@admin/shared/ui/EmptyState';
import { FilterChips } from '@admin/shared/ui/FilterChips';
import { useUrlParams, useUrlText } from '@admin/shared/url/useUrlParams';

const SEARCH_DEBOUNCE_MS = 250;

/**
 * Who was busiest in the window (D-125): one row per active user, most messages
 * first, a page at a time. "Load more" follows the server's cursor; changing the
 * range starts again from the first page (the query key carries the range).
 *
 * Search and sort act on the rows loaded so far and live in the URL (`q`, `sort`),
 * so a filtered, sorted view can be bookmarked or sent.
 */
export function UsersPage() {
  const { t, formatNumber } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);
  const query = useUsersQuery(days);
  const { params, update } = useUrlParams();
  const search = useUrlText(USERS_PARAM.q, SEARCH_DEBOUNCE_MS);

  const view = parseUsersView(params);
  const loaded = useMemo(() => flattenPages(query.data?.pages ?? []), [query.data]);
  const rows = useMemo(() => viewUsers(loaded, view), [loaded, view.q, view.sort?.key, view.sort?.dir]);
  const filtered = hasUserFilters(view);

  const columns: readonly Column<(typeof rows)[number], UserSortKey>[] = [
    {
      key: 'name',
      header: t('users.col.name'),
      sortable: true,
      cell: (user) => userLabel(user),
      cellClass: 'max-w-56 truncate',
      skeleton: 'w-32',
    },
    {
      key: 'email',
      header: t('users.col.email'),
      sortable: true,
      cell: (user) => user.email,
      cellClass: 'max-w-64 truncate text-text-secondary',
      skeleton: 'w-40',
    },
    {
      key: 'messages',
      header: t('users.col.messages'),
      align: 'right',
      sortable: true,
      firstDir: 'desc',
      cell: (user) => formatNumber(user.messagesSent),
      skeleton: 'w-10',
    },
    {
      key: 'reactions',
      header: t('users.col.reactions'),
      align: 'right',
      sortable: true,
      firstDir: 'desc',
      cell: (user) => formatNumber(user.reactionsGiven),
      skeleton: 'w-10',
    },
    {
      key: 'activeDays',
      header: t('users.col.activeDays'),
      align: 'right',
      sortable: true,
      firstDir: 'desc',
      cell: (user) => formatNumber(user.activeDays),
      skeleton: 'w-8',
    },
  ];

  const clearFilters = () => {
    search.clear();
  };

  return (
    <div className="pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('users.title')}</h1>
        <RangePicker value={days} onChange={setDays} />
      </div>

      <input
        type="search"
        value={search.text}
        onChange={(event) => search.setText(event.target.value)}
        aria-label={t('users.search')}
        placeholder={t('users.search')}
        className="mb-3 w-full rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap sm:max-w-xs"
      />

      <FilterChips
        chips={
          view.q === ''
            ? []
            : [{ id: 'q', label: t('filter.field', { field: t('filter.search'), value: view.q }) }]
        }
        onRemove={clearFilters}
        onClear={clearFilters}
      />

      {query.isError && !query.isFetchNextPageError ? (
        <EmptyState
          kind="error"
          message={t('users.loadFailed')}
          action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
        />
      ) : query.isSuccess && loaded.length === 0 ? (
        <EmptyState kind="empty" message={t('users.empty')} />
      ) : query.isSuccess && rows.length === 0 ? (
        <EmptyState
          kind="filtered"
          message={t('table.emptyFiltered')}
          action={{ label: t('table.clearFilters'), onClick: clearFilters }}
        />
      ) : (
        <section className="rounded-panel border border-hairline bg-panel-bg">
          <DataTable
            caption={t('users.title')}
            columns={columns}
            rows={rows}
            rowKey={(user) => user.userId}
            sort={view.sort}
            onSort={(next) => update({ [USERS_PARAM.sort]: formatSort(next) })}
            loading={query.isPending}
            minWidthClass="lg:min-w-[40rem]"
          />
          {query.isSuccess && (
            <TableFooter
              shown={rows.length}
              loaded={loaded.length}
              filtered={filtered}
              hasMore={query.hasNextPage}
              sorted={view.sort !== null || filtered}
              isFetchingMore={query.isFetchingNextPage}
              fetchMoreFailed={query.isFetchNextPageError}
              onLoadMore={() => void query.fetchNextPage()}
              labels={{
                loadMore: t('users.loadMore'),
                loadingMore: t('users.loadingMore'),
                loadMoreFailed: t('users.loadMoreFailed'),
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}
