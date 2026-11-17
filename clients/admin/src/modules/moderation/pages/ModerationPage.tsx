import { useState } from 'react';
import { useModerationQuery } from '@admin/modules/moderation/hooks/useModeration';
import {
  conversationLabel,
  flattenModerationPages,
  isLongText,
} from '@admin/modules/moderation/model/entries';
import { useI18n } from '@admin/shared/i18n';

function OriginalText({ body }: { readonly body: string | null }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (body === null || body.length === 0)
    return <span className="text-text-muted">{t('moderation.noText')}</span>;
  const long = isLongText(body);
  return (
    <div>
      <p className={`whitespace-pre-wrap break-words ${long && !open ? 'line-clamp-3' : ''}`}>{body}</p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mt-1 inline-flex min-h-tap items-center text-xs font-medium text-accent-strong hover:underline pointer-fine:min-h-0"
        >
          {open ? t('moderation.collapse') : t('moderation.expand')}
        </button>
      )}
    </div>
  );
}

/** The messages moderation retracted (FR-7.2), newest first, a page at a time. */
export function ModerationPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const query = useModerationQuery();
  const rows = flattenModerationPages(query.data?.pages ?? []);
  const head = 'px-3 py-2 text-left font-medium';

  return (
    <div className="pb-4">
      <h1 className="mb-4 text-lg font-semibold">{t('moderation.title')}</h1>

      {query.isPending && <p className="text-sm text-text-secondary">{t('moderation.loading')}</p>}

      {query.isError && !query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          {t('moderation.loadFailed')}
        </p>
      )}

      {query.isSuccess && rows.length === 0 && (
        <p className="text-sm text-text-muted">{t('moderation.empty')}</p>
      )}

      {rows.length > 0 && (
        <section className="rounded-panel border border-hairline bg-panel-bg">
          <div className="overflow-x-auto">
            <table role="table" className="stack-table w-full text-sm lg:min-w-[42rem]">
              <thead role="rowgroup">
                <tr role="row" className="border-b border-hairline text-xs text-text-secondary">
                  <th role="columnheader" scope="col" className={head}>
                    {t('moderation.col.time')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('moderation.col.sender')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('moderation.col.conversation')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('moderation.col.reason')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('moderation.col.text')}
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((entry) => (
                  <tr
                    key={entry.messageId}
                    role="row"
                    className="border-b border-hairline align-top last:border-b-0"
                  >
                    <td
                      role="cell"
                      data-label={t('moderation.col.time')}
                      className="whitespace-nowrap px-3 py-2 text-text-secondary"
                    >
                      {formatDateTime(entry.retractedAt)}
                    </td>
                    <td
                      role="cell"
                      data-label={t('moderation.col.sender')}
                      className="max-w-40 truncate px-3 py-2"
                    >
                      {entry.senderName}
                    </td>
                    <td
                      role="cell"
                      data-label={t('moderation.col.conversation')}
                      className="max-w-48 truncate px-3 py-2"
                    >
                      {conversationLabel(entry) ?? t('moderation.direct')}
                    </td>
                    <td role="cell" data-label={t('moderation.col.reason')} className="max-w-48 px-3 py-2">
                      {entry.reason}
                    </td>
                    <td
                      role="cell"
                      data-label={t('moderation.col.text')}
                      data-block
                      className="max-w-md px-3 py-2"
                    >
                      <OriginalText body={entry.body} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-3 py-2">
            <p className="text-xs text-text-secondary">
              {t('moderation.shown', { count: formatNumber(rows.length) })}
            </p>
            <div className="flex items-center gap-3">
              {query.isFetchNextPageError && (
                <p role="alert" className="text-xs text-danger">
                  {t('moderation.loadMoreFailed')}
                </p>
              )}
              {query.hasNextPage && (
                <button
                  type="button"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                  className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
                >
                  {query.isFetchingNextPage ? t('moderation.loadingMore') : t('moderation.loadMore')}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
