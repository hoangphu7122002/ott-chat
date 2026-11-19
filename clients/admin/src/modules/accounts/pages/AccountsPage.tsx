import { useMemo, useState } from 'react';
import type { AccountDeletionStatus } from '@identity/contract/api/account-deletion';
import type { AdminUserDto } from '@identity/contract/api/admin';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import {
  SEARCH_DEBOUNCE_MS,
  useAccountActionMutation,
  useAccountsQuery,
  useDeleteAccountMutation,
} from '@admin/modules/accounts/hooks/useAccounts';
import {
  accountLabel,
  actionFor,
  canDeleteAccount,
  canRetryDeletion,
  classifyActionError,
  deletionBadge,
  deletionStepRows,
  deriveStatus,
  flattenAccountPages,
  reasonParam,
  searchParam,
} from '@admin/modules/accounts/model/accounts';
import type { AccountAction } from '@admin/modules/accounts/model/accounts';
import {
  ACCOUNTS_PARAM,
  ACCOUNT_STATUS_FILTERS,
  hasAccountFilters,
  parseAccountsView,
  viewAccounts,
} from '@admin/modules/accounts/model/view';
import type { AccountSortKey } from '@admin/modules/accounts/model/view';
import { ApiResultError } from '@admin/api/errors';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { TableFooter } from '@admin/shared/table/TableFooter';
import { formatSort } from '@admin/shared/table/sort';
import { Dialog } from '@admin/shared/ui/Dialog';
import { EmptyState } from '@admin/shared/ui/EmptyState';
import { FilterChips } from '@admin/shared/ui/FilterChips';
import { SelectField } from '@admin/shared/ui/SelectField';
import { useUrlParams, useUrlText } from '@admin/shared/url/useUrlParams';

const ROW_BUTTON =
  'rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm';

const BADGE = 'inline-block rounded-field px-2 py-0.5 text-xs font-medium';

const STATUS_LABEL = {
  active: 'accounts.status.active',
  locked: 'accounts.filter.locked',
  deleted: 'accounts.status.deleted',
  admin: 'accounts.status.admin',
} as const satisfies Record<(typeof ACCOUNT_STATUS_FILTERS)[number], MessageKey>;

const DELETION_LABEL = {
  pending: 'accounts.deletion.pending',
  in_progress: 'accounts.deletion.in_progress',
  completed: 'accounts.deletion.completed',
  blocked: 'accounts.deletion.blocked',
} as const satisfies Record<AccountDeletionStatus, MessageKey>;

function StatusBadges({ user }: { readonly user: AdminUserDto }) {
  const { t, formatDateTime } = useI18n();
  const { state, isAdmin } = deriveStatus(user, new Date());
  const badge = deletionBadge(user.deletion);
  return (
    <div className="flex flex-wrap justify-end gap-1 lg:justify-start">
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
      {badge !== null && (
        <span
          data-testid="deletion-badge"
          className={`${BADGE} ${badge === 'blocked' ? 'bg-danger/10 text-danger' : 'bg-surface-hover text-text-secondary'}`}
        >
          {t(DELETION_LABEL[badge])}
        </span>
      )}
      {isAdmin && (
        <span className={`${BADGE} bg-accent-soft text-accent-fg`}>
          {t(user.roles.includes('superadmin') ? 'accounts.status.superadmin' : 'accounts.status.admin')}
        </span>
      )}
      {user.deletion !== null && (
        <ul data-testid="deletion-steps" className="mt-1 w-full text-xs text-text-secondary">
          {deletionStepRows(user.deletion).map(({ step, state }) => (
            <li key={step} className={state === 'failed' ? 'text-danger' : undefined}>
              {t(`accounts.deletion.step.${step}`)}: {t(`accounts.deletion.stepState.${state}`)}
            </li>
          ))}
          {user.deletion.blockedReason !== null && (
            <li className="text-danger">
              {t('accounts.deletion.blockedReason', { reason: user.deletion.blockedReason })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

interface Pending {
  readonly user: AdminUserDto;
  readonly action: AccountAction | 'delete' | 'retry';
}

/**
 * Permanent deletion (FR-1.11), or a retry of a blocked one — the same request.
 * Says it is permanent; the reason is optional and sent only on a first delete.
 */
function DeleteDialog({
  user,
  retry,
  onClose,
  onDone,
}: {
  readonly user: AdminUserDto;
  readonly retry: boolean;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useDeleteAccountMutation();
  const [reason, setReason] = useState('');
  const name = accountLabel(user);

  const failure =
    mutation.error instanceof ApiResultError ? classifyActionError(mutation.error.apiError) : 'generic';
  const failureKey = {
    conflict: 'accounts.error.deleteConflict',
    notFound: 'accounts.error.notFound',
    generic: 'accounts.error.generic',
  } as const;

  return (
    <Dialog
      title={t(retry ? 'accounts.delete.retryTitle' : 'accounts.delete.title', { name })}
      onClose={onClose}
      busy={mutation.isPending}
    >
      <div data-testid="delete-account-dialog">
        <p className="mt-2 text-sm text-text-secondary">
          {t(retry ? 'accounts.delete.retryBody' : 'accounts.delete.body')}
        </p>

        {!retry && (
          <label className="mt-4 block text-sm">
            <span className="mb-1 block font-medium">{t('accounts.lock.reason')}</span>
            <textarea
              data-testid="delete-account-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              className="w-full rounded-field border border-hairline bg-panel-bg px-3 py-2"
            />
          </label>
        )}

        {mutation.isError && (
          <p role="alert" data-testid="delete-account-error" className="mt-3 text-sm text-danger">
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
            data-testid="delete-account-confirm"
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate(
                { userId: user.userId, reason: retry ? undefined : reasonParam(reason) },
                { onSuccess: () => onDone(t('accounts.deleted')) },
              )
            }
            className="rounded-field bg-danger px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60"
          >
            {mutation.isPending
              ? t('accounts.working')
              : t(retry ? 'accounts.delete.retryConfirm' : 'accounts.delete.confirm')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** Confirm / Cancel for one action. A lock may carry a reason; an unlock is a plain confirm. */
type ActionPending = Pending & { readonly action: AccountAction };

function ActionDialog({
  pending,
  onClose,
  onDone,
}: {
  readonly pending: ActionPending;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useAccountActionMutation();
  const [reason, setReason] = useState('');
  const { user, action } = pending;
  const name = accountLabel(user);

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
    <Dialog
      title={t(action === 'lock' ? 'accounts.lock.title' : 'accounts.unlock.title', { name })}
      onClose={onClose}
      busy={mutation.isPending}
    >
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
    </Dialog>
  );
}

/**
 * Every account, newest first, with search, lock/unlock, and "Load more" (D-126).
 *
 * The search text is the server's `q`; the status filter and the sort act on the
 * rows loaded so far. All three live in the URL (`q`, `status`, `sort`).
 */
export function AccountsPage() {
  const { t, formatDateTime } = useI18n();
  const { state } = useAuth();
  const myUserId = state.status === 'admin' ? state.me.userId : '';

  const { params, update } = useUrlParams();
  const search = useUrlText(ACCOUNTS_PARAM.q, SEARCH_DEBOUNCE_MS);
  const view = parseAccountsView(params);
  const query = useAccountsQuery(searchParam(view.q));
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loaded = useMemo(() => flattenAccountPages(query.data?.pages ?? []), [query.data]);
  const now = new Date();
  const rows = useMemo(
    () => viewAccounts(loaded, view, new Date()),
    [loaded, view.status, view.sort?.key, view.sort?.dir],
  );
  const filtered = hasAccountFilters(view);

  const clearFilters = () => {
    search.clear();
    update({ [ACCOUNTS_PARAM.status]: null });
  };

  const chips = [
    ...(view.q === ''
      ? []
      : [{ id: 'q', label: t('filter.field', { field: t('filter.search'), value: view.q }) }]),
    ...(view.status === undefined
      ? []
      : [
          {
            id: 'status',
            label: t('filter.field', {
              field: t('accounts.filter.status'),
              value: t(STATUS_LABEL[view.status]),
            }),
          },
        ]),
  ];

  const columns: readonly Column<AdminUserDto, AccountSortKey | 'actions'>[] = [
    {
      key: 'name',
      header: t('accounts.col.name'),
      sortable: true,
      cell: (user) => accountLabel(user),
      cellClass: 'max-w-56 truncate',
      skeleton: 'w-32',
    },
    {
      key: 'email',
      header: t('accounts.col.email'),
      sortable: true,
      cell: (user) => user.email,
      cellClass: 'max-w-64 truncate text-text-secondary',
      skeleton: 'w-40',
    },
    {
      key: 'created',
      header: t('accounts.col.created'),
      sortable: true,
      firstDir: 'desc',
      cell: (user) => formatDateTime(user.createdAt),
      cellClass: 'whitespace-nowrap text-text-secondary',
      skeleton: 'w-28',
    },
    {
      key: 'status',
      header: t('accounts.col.status'),
      sortable: true,
      cell: (user) => <StatusBadges user={user} />,
      skeleton: 'w-20',
    },
    {
      key: 'actions',
      header: t('accounts.col.actions'),
      align: 'right',
      actions: true,
      cell: (user) => {
        const action = actionFor(user, myUserId, now);
        const remove = canDeleteAccount(user, myUserId);
        const retry = canRetryDeletion(user, myUserId);
        if (action === null && !remove && !retry) return null;
        const open = (next: Pending['action']) => () => {
          setNotice(null);
          setPending({ user, action: next });
        };
        return (
          <div className="flex flex-wrap justify-end gap-1">
            {action !== null && (
              <button type="button" onClick={open(action)} className={ROW_BUTTON}>
                {t(action === 'lock' ? 'accounts.lock' : 'accounts.unlock')}
              </button>
            )}
            {remove && (
              <button
                type="button"
                data-testid="account-delete"
                onClick={open('delete')}
                className={`${ROW_BUTTON} text-danger`}
              >
                {t('accounts.deleteAccount')}
              </button>
            )}
            {retry && (
              <button
                type="button"
                data-testid="account-retry-deletion"
                onClick={open('retry')}
                className={ROW_BUTTON}
              >
                {t('accounts.retryDeletion')}
              </button>
            )}
          </div>
        );
      },
      skeleton: 'w-14',
    },
  ];

  return (
    <div className="pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('accounts.title')}</h1>
        <input
          type="search"
          value={search.text}
          onChange={(e) => search.setText(e.target.value)}
          aria-label={t('accounts.search')}
          placeholder={t('accounts.search')}
          className="w-full rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap sm:max-w-xs"
        />
      </div>

      <div className="mb-3">
        <SelectField
          label={t('accounts.filter.status')}
          value={view.status ?? ''}
          onChange={(value) => update({ [ACCOUNTS_PARAM.status]: value })}
          anyLabel={t('accounts.filter.statusAny')}
          options={ACCOUNT_STATUS_FILTERS.map((value) => ({ value, label: t(STATUS_LABEL[value]) }))}
        />
      </div>

      <FilterChips
        chips={chips}
        onRemove={(id) => (id === 'q' ? search.clear() : update({ [ACCOUNTS_PARAM.status]: null }))}
        onClear={clearFilters}
      />

      {notice !== null && (
        <p role="status" className="mb-3 text-sm text-text-secondary">
          {notice}
        </p>
      )}

      {query.isError && !query.isFetchNextPageError ? (
        <EmptyState
          kind="error"
          message={t('accounts.loadFailed')}
          action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
        />
      ) : query.isSuccess && loaded.length === 0 ? (
        filtered ? (
          <EmptyState
            kind="filtered"
            message={t('table.emptyFiltered')}
            action={{ label: t('table.clearFilters'), onClick: clearFilters }}
          />
        ) : (
          <EmptyState kind="empty" message={t('accounts.empty')} />
        )
      ) : query.isSuccess && rows.length === 0 ? (
        <EmptyState
          kind="filtered"
          message={t('table.emptyFiltered')}
          action={{ label: t('table.clearFilters'), onClick: clearFilters }}
        />
      ) : (
        <section className="rounded-panel border border-hairline bg-panel-bg">
          <DataTable
            caption={t('accounts.title')}
            columns={columns}
            rows={rows}
            rowKey={(user) => user.userId}
            sort={view.sort}
            onSort={(next) => update({ [ACCOUNTS_PARAM.sort]: formatSort(next) })}
            loading={query.isPending}
          />
          {query.isSuccess && (
            <TableFooter
              shown={rows.length}
              loaded={loaded.length}
              filtered={view.status !== undefined}
              hasMore={query.hasNextPage}
              sorted={view.sort !== null || view.status !== undefined}
              isFetchingMore={query.isFetchingNextPage}
              fetchMoreFailed={query.isFetchNextPageError}
              onLoadMore={() => void query.fetchNextPage()}
              labels={{
                loadMore: t('accounts.loadMore'),
                loadingMore: t('accounts.loadingMore'),
                loadMoreFailed: t('accounts.loadMoreFailed'),
              }}
            />
          )}
        </section>
      )}

      {pending !== null && (pending.action === 'delete' || pending.action === 'retry') && (
        <DeleteDialog
          key={`${pending.action}:${pending.user.userId}`}
          user={pending.user}
          retry={pending.action === 'retry'}
          onClose={() => setPending(null)}
          onDone={(message) => {
            setNotice(`${message}: ${accountLabel(pending.user)}`);
            setPending(null);
          }}
        />
      )}
      {pending !== null && (pending.action === 'lock' || pending.action === 'unlock') && (
        <ActionDialog
          key={`${pending.action}:${pending.user.userId}`}
          pending={{ user: pending.user, action: pending.action }}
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
