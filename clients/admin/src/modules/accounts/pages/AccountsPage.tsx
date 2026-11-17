import { useEffect, useState } from 'react';
import type { AdminUserDto } from '@identity/contract/api/admin';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import {
  SEARCH_DEBOUNCE_MS,
  useAccountActionMutation,
  useAccountsQuery,
  useDebouncedValue,
} from '@admin/modules/accounts/hooks/useAccounts';
import {
  accountLabel,
  actionFor,
  classifyActionError,
  deriveStatus,
  flattenAccountPages,
  reasonParam,
  searchParam,
} from '@admin/modules/accounts/model/accounts';
import type { AccountAction } from '@admin/modules/accounts/model/accounts';
import { ApiResultError } from '@admin/api/errors';
import { useI18n } from '@admin/shared/i18n';

const BADGE = 'inline-block rounded-field px-2 py-0.5 text-xs font-medium';

function StatusBadges({ user }: { readonly user: AdminUserDto }) {
  const { t, formatDateTime } = useI18n();
  const { state, isAdmin } = deriveStatus(user, new Date());
  return (
    <div className="flex flex-wrap gap-1">
      {state.kind === 'active' && (
        <span className={`${BADGE} bg-surface-hover text-text-secondary`}>{t('accounts.status.active')}</span>
      )}
      {state.kind === 'locked' && (
        <span className={`${BADGE} bg-danger/10 text-danger`}>
          {t('accounts.status.lockedUntil', { time: formatDateTime(state.until) })}
        </span>
      )}
      {state.kind === 'deleted' && (
        <span className={`${BADGE} bg-surface-hover text-text-muted`}>{t('accounts.status.deleted')}</span>
      )}
      {isAdmin && (
        <span className={`${BADGE} bg-accent-soft text-accent-strong`}>{t('accounts.status.admin')}</span>
      )}
    </div>
  );
}

interface Pending {
  readonly user: AdminUserDto;
  readonly action: AccountAction;
}

/** Confirm / Cancel for one action. A lock may carry a reason; an unlock is a plain confirm. */
function ActionDialog({
  pending,
  onClose,
  onDone,
}: {
  readonly pending: Pending;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useAccountActionMutation();
  const [reason, setReason] = useState('');
  const { user, action } = pending;
  const name = accountLabel(user);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !mutation.isPending) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, mutation.isPending]);

  const confirm = () =>
    mutation.mutate(
      { userId: user.userId, action, reason: action === 'lock' ? reasonParam(reason) : undefined },
      { onSuccess: () => onDone(t(action === 'lock' ? 'accounts.locked' : 'accounts.unlocked')) },
    );

  const failure =
    mutation.error instanceof ApiResultError ? classifyActionError(mutation.error.apiError) : 'generic';
  const failureKey = {
    conflict: 'accounts.error.conflict',
    notFound: 'accounts.error.notFound',
    generic: 'accounts.error.generic',
  } as const;

  return (
    <div className="fixed inset-0 z-10 flex items-end justify-center bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-dialog-title"
        className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-panel bg-panel-bg p-5 shadow-panel"
      >
        <h2 id="account-dialog-title" className="text-base font-semibold">
          {t(action === 'lock' ? 'accounts.lock.title' : 'accounts.unlock.title', { name })}
        </h2>
        <p className="mt-2 text-sm text-text-secondary">
          {t(action === 'lock' ? 'accounts.lock.body' : 'accounts.unlock.body')}
        </p>

        {action === 'lock' && (
          <label className="mt-4 block text-sm">
            <span className="mb-1 block font-medium">{t('accounts.lock.reason')}</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              className="w-full rounded-field border border-hairline bg-panel-bg px-3 py-2"
            />
          </label>
        )}

        {mutation.isError && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {t(failureKey[failure])}
          </p>
        )}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={onClose}
            className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
          >
            {t('accounts.cancel')}
          </button>
          <button
            type="button"
            disabled={mutation.isPending}
            onClick={confirm}
            className="rounded-field bg-accent px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60"
          >
            {mutation.isPending
              ? t('accounts.working')
              : t(action === 'lock' ? 'accounts.lock.confirm' : 'accounts.unlock.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Every account, newest first, with search, lock/unlock, and "Load more" (D-126). */
export function AccountsPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const { state } = useAuth();
  const myUserId = state.status === 'admin' ? state.me.userId : '';

  const [text, setText] = useState('');
  const q = searchParam(useDebouncedValue(text, SEARCH_DEBOUNCE_MS));
  const query = useAccountsQuery(q);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = flattenAccountPages(query.data?.pages ?? []);
  const now = new Date();
  const head = 'px-3 py-2 text-left font-medium';

  return (
    <div className="pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('accounts.title')}</h1>
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t('accounts.search')}
          placeholder={t('accounts.search')}
          className="w-full rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap sm:max-w-xs"
        />
      </div>

      {notice !== null && (
        <p role="status" className="mb-3 text-sm text-text-secondary">
          {notice}
        </p>
      )}

      {query.isPending && <p className="text-sm text-text-secondary">{t('accounts.loading')}</p>}

      {query.isError && !query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-danger">
          {t('accounts.loadFailed')}
        </p>
      )}

      {query.isSuccess && rows.length === 0 && (
        <p className="text-sm text-text-muted">{t('accounts.empty')}</p>
      )}

      {rows.length > 0 && (
        <section className="rounded-panel border border-hairline bg-panel-bg">
          <div className="overflow-x-auto">
            <table role="table" className="stack-table w-full text-sm lg:min-w-[42rem]">
              <thead role="rowgroup">
                <tr role="row" className="border-b border-hairline text-xs text-text-secondary">
                  <th role="columnheader" scope="col" className={head}>
                    {t('accounts.col.name')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('accounts.col.email')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('accounts.col.created')}
                  </th>
                  <th role="columnheader" scope="col" className={head}>
                    {t('accounts.col.status')}
                  </th>
                  <th role="columnheader" scope="col" className="px-3 py-2 text-right font-medium">
                    {t('accounts.col.actions')}
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((user) => {
                  const action = actionFor(user, myUserId, now);
                  return (
                    <tr key={user.userId} role="row" className="border-b border-hairline last:border-b-0">
                      <td
                        role="cell"
                        data-label={t('accounts.col.name')}
                        className="max-w-56 truncate px-3 py-2"
                      >
                        {accountLabel(user)}
                      </td>
                      <td
                        role="cell"
                        data-label={t('accounts.col.email')}
                        className="max-w-64 truncate px-3 py-2 text-text-secondary"
                      >
                        {user.email}
                      </td>
                      <td
                        role="cell"
                        data-label={t('accounts.col.created')}
                        className="whitespace-nowrap px-3 py-2 text-text-secondary"
                      >
                        {formatDateTime(user.createdAt)}
                      </td>
                      <td role="cell" data-label={t('accounts.col.status')} className="px-3 py-2">
                        <StatusBadges user={user} />
                      </td>
                      <td role="cell" className="stack-actions px-3 py-2 text-right">
                        {action !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              setNotice(null);
                              setPending({ user, action });
                            }}
                            className="rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm"
                          >
                            {t(action === 'lock' ? 'accounts.lock' : 'accounts.unlock')}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-3 py-2">
            <p className="text-xs text-text-secondary">
              {t('accounts.shown', { count: formatNumber(rows.length) })}
            </p>
            <div className="flex items-center gap-3">
              {query.isFetchNextPageError && (
                <p role="alert" className="text-xs text-danger">
                  {t('accounts.loadMoreFailed')}
                </p>
              )}
              {query.hasNextPage && (
                <button
                  type="button"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                  className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
                >
                  {query.isFetchingNextPage ? t('accounts.loadingMore') : t('accounts.loadMore')}
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {pending !== null && (
        <ActionDialog
          key={`${pending.action}:${pending.user.userId}`}
          pending={pending}
          onClose={() => setPending(null)}
          onDone={(message) => {
            setNotice(`${message}: ${accountLabel(pending.user)}`);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}
