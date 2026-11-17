import { useState } from 'react';
import { RangePicker } from '@admin/modules/analytics/components';
import { useUsersQuery } from '@admin/modules/analytics/hooks/useStatistics';
import { STATISTICS_WINDOW_DAYS } from '@admin/modules/analytics/model';
import type { StatisticsWindow } from '@admin/modules/analytics/model';
import { flattenPages, userLabel } from '@admin/modules/users/model/pages';
import { useI18n } from '@admin/shared/i18n';

/**
 * Who was busiest in the window (D-125): one row per active user, most messages
 * first, a page at a time. "Load more" follows the server's cursor; changing the
 * range starts again from the first page (the query key carries the range).
 */
export function UsersPage() {
  const { t, formatNumber } = useI18n();
  const [days, setDays] = useState<StatisticsWindow>(STATISTICS_WINDOW_DAYS);
  const query = useUsersQuery(days);

  const rows = flattenPages(query.data?.pages ?? []);
  const cell = 'px-3 py-2 text-right tabular-nums';

  return (
    <div className="pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('users.title')}</h1>
        <RangePicker value={days} onChange={setDays} />
      </div>

      {query.isPending && <p className="text-sm text-text-secondary">{t('users.loading')}</p>}

      {query.isError && !query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          {t('users.loadFailed')}
        </p>
      )}

      {query.isSuccess && rows.length === 0 && <p className="text-sm text-text-muted">{t('users.empty')}</p>}

      {rows.length > 0 && (
        <section className="rounded-panel border border-hairline bg-panel-bg">
          <div className="overflow-x-auto">
            <table role="table" className="stack-table w-full text-sm lg:min-w-[40rem]">
              <thead role="rowgroup">
                <tr role="row" className="border-b border-hairline text-xs text-text-secondary">
                  <th role="columnheader" scope="col" className="px-3 py-2 text-left font-medium">
                    {t('users.col.name')}
                  </th>
                  <th role="columnheader" scope="col" className="px-3 py-2 text-left font-medium">
                    {t('users.col.email')}
                  </th>
                  <th role="columnheader" scope="col" className="px-3 py-2 text-right font-medium">
                    {t('users.col.messages')}
                  </th>
                  <th role="columnheader" scope="col" className="px-3 py-2 text-right font-medium">
                    {t('users.col.reactions')}
                  </th>
                  <th role="columnheader" scope="col" className="px-3 py-2 text-right font-medium">
                    {t('users.col.activeDays')}
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((user) => (
                  <tr key={user.userId} role="row" className="border-b border-hairline last:border-b-0">
                    <td role="cell" data-label={t('users.col.name')} className="max-w-56 truncate px-3 py-2">
                      {userLabel(user)}
                    </td>
                    <td
                      role="cell"
                      data-label={t('users.col.email')}
                      className="max-w-64 truncate px-3 py-2 text-text-secondary"
                    >
                      {user.email}
                    </td>
                    <td role="cell" data-label={t('users.col.messages')} className={cell}>
                      {formatNumber(user.messagesSent)}
                    </td>
                    <td role="cell" data-label={t('users.col.reactions')} className={cell}>
                      {formatNumber(user.reactionsGiven)}
                    </td>
                    <td role="cell" data-label={t('users.col.activeDays')} className={cell}>
                      {formatNumber(user.activeDays)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-3 py-2">
            <p className="text-xs text-text-secondary">
              {t('users.shown', { count: formatNumber(rows.length) })}
            </p>
            <div className="flex items-center gap-3">
              {query.isFetchNextPageError && (
                <p role="alert" className="text-xs text-danger">
                  {t('users.loadMoreFailed')}
                </p>
              )}
              {query.hasNextPage && (
                <button
                  type="button"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                  className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
                >
                  {query.isFetchingNextPage ? t('users.loadingMore') : t('users.loadMore')}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
