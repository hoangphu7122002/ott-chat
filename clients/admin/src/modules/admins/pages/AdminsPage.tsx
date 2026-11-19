import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminEntryDto } from '@identity/contract/api/admin';
import { ApiResultError } from '@admin/api/errors';
import {
  useAdminsQuery,
  useGrantAdminMutation,
  useRevokeAdminMutation,
} from '@admin/modules/admins/hooks/useAdmins';
import {
  adminLabel,
  classifyGrantError,
  classifyRevokeError,
  revokeBlock,
  validateGrantEmail,
} from '@admin/modules/admins/model/admins';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { Dialog } from '@admin/shared/ui/Dialog';
import { EmptyState } from '@admin/shared/ui/EmptyState';

const ROW_BUTTON =
  'rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent';

const GRANT_ERROR = {
  invalid: 'admins.error.invalid',
  noAccount: 'admins.error.noAccount',
  rateLimited: 'admins.error.rateLimited',
  generic: 'admins.error.generic',
} as const satisfies Record<string, MessageKey>;

const REVOKE_ERROR = {
  conflict: 'admins.error.revokeConflict',
  notFound: 'admins.error.revokeNotFound',
  rateLimited: 'admins.error.rateLimited',
  generic: 'admins.error.generic',
} as const satisfies Record<string, MessageKey>;

/** Add an administrator by the email of an account that already exists. */
function GrantForm({ onGranted }: { readonly onGranted: (message: string) => void }) {
  const { t } = useI18n();
  const mutation = useGrantAdminMutation();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [focusAlert, setFocusAlert] = useState(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const inputId = `${formId}-email`;
  const errorId = `${formId}-error`;

  useEffect(() => {
    if (focusAlert > 0) alertRef.current?.focus();
  }, [focusAlert]);

  const serverError =
    mutation.error instanceof ApiResultError
      ? GRANT_ERROR[classifyGrantError(mutation.error.apiError)]
      : null;
  const errorKey: MessageKey | null = invalid
    ? GRANT_ERROR.invalid
    : mutation.isError
      ? (serverError ?? GRANT_ERROR.generic)
      : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const checked = validateGrantEmail(email);
    if ('error' in checked) {
      setInvalid(true);
      setFocusAlert((count) => count + 1);
      return;
    }
    setInvalid(false);
    mutation.mutate(checked.email, {
      onSuccess: ({ admin, alreadyAdmin }) => {
        setEmail('');
        onGranted(t(alreadyAdmin ? 'admins.alreadyAdmin' : 'admins.granted', { name: adminLabel(admin) }));
      },
      onError: () => setFocusAlert((count) => count + 1),
    });
  }

  return (
    <form noValidate onSubmit={submit} className="rounded-panel border border-hairline bg-panel-bg p-4">
      <h2 className="text-base font-semibold">{t('admins.add.title')}</h2>
      <p className="mt-1 text-sm text-text-secondary">{t('admins.add.hint')}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="mb-1 block text-sm font-medium">
            {t('admins.add.email')}
          </label>
          <input
            id={inputId}
            type="email"
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setInvalid(false);
              if (mutation.isError) mutation.reset();
            }}
            aria-invalid={errorKey === null ? undefined : true}
            aria-describedby={errorKey === null ? undefined : errorId}
            className={`block w-full rounded-field border bg-panel-bg px-3 py-2 text-base text-text-primary pointer-coarse:min-h-tap ${
              errorKey === null ? 'border-hairline' : 'border-danger'
            }`}
          />
        </div>
        <button
          type="submit"
          aria-disabled={mutation.isPending}
          aria-busy={mutation.isPending}
          className="rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast aria-disabled:cursor-wait aria-disabled:opacity-60 sm:mt-6 pointer-coarse:min-h-tap"
        >
          {mutation.isPending ? t('admins.add.working') : t('admins.add.submit')}
        </button>
      </div>
      {errorKey !== null && (
        <p
          ref={alertRef}
          id={errorId}
          role="alert"
          tabIndex={-1}
          className="mt-2 text-sm font-medium text-danger"
        >
          {t(errorKey)}
        </p>
      )}
    </form>
  );
}

/** Confirm taking admin access away. Says what it does and that the person can be granted it again. */
function RevokeDialog({
  admin,
  onClose,
  onDone,
}: {
  readonly admin: AdminEntryDto;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useRevokeAdminMutation();
  const name = adminLabel(admin);
  const failure =
    mutation.error instanceof ApiResultError ? classifyRevokeError(mutation.error.apiError) : 'generic';

  return (
    <Dialog title={t('admins.revoke.title', { name })} onClose={onClose} busy={mutation.isPending}>
      <p className="mt-2 text-sm text-text-secondary">{t('admins.revoke.body', { email: admin.email })}</p>

      {mutation.isError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(REVOKE_ERROR[failure])}
        </p>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={onClose}
          className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
        >
          {t('admins.cancel')}
        </button>
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() =>
            mutation.mutate(admin.userId, { onSuccess: () => onDone(t('admins.revoked', { name })) })
          }
          className="rounded-field bg-danger px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60"
        >
          {mutation.isPending ? t('admins.working') : t('admins.revoke.confirm')}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * Who administers the system (D-154): the live admins, a form to add one by the
 * email of an existing account, and Revoke with a confirm — disabled for yourself
 * (the server refuses it too, 409), and never for the last admin.
 */
export function AdminsPage() {
  const { t, formatDateTime } = useI18n();
  const { state } = useAuth();
  const myUserId = state.status === 'admin' ? state.me.userId : '';
  const query = useAdminsQuery();
  const [pending, setPending] = useState<AdminEntryDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const admins = query.data?.items ?? [];

  const columns: readonly Column<AdminEntryDto, 'actions' | 'name' | 'email' | 'since' | 'grantedBy'>[] = [
    {
      key: 'name',
      header: t('admins.col.name'),
      cell: (admin) => (
        <>
          {adminLabel(admin)}
          {admin.userId === myUserId && (
            <span className="ml-2 inline-block rounded-field bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-fg">
              {t('admins.you')}
            </span>
          )}
        </>
      ),
      cellClass: 'max-w-56 truncate',
      skeleton: 'w-32',
    },
    {
      key: 'email',
      header: t('admins.col.email'),
      cell: (admin) => admin.email,
      cellClass: 'max-w-64 truncate text-text-secondary',
      skeleton: 'w-40',
    },
    {
      key: 'since',
      header: t('admins.col.since'),
      cell: (admin) => formatDateTime(admin.since),
      cellClass: 'whitespace-nowrap text-text-secondary',
      skeleton: 'w-28',
    },
    {
      key: 'grantedBy',
      header: t('admins.col.grantedBy'),
      cell: (admin) => admin.grantedByEmail ?? t('admins.grantedByHand'),
      cellClass: 'max-w-64 truncate text-text-secondary',
      skeleton: 'w-32',
    },
    {
      key: 'actions',
      header: t('admins.col.actions'),
      align: 'right',
      actions: true,
      cell: (admin) => {
        const block = revokeBlock(admin, myUserId, admins);
        return (
          <button
            type="button"
            data-testid="admin-revoke"
            disabled={block !== null}
            title={
              block === null ? undefined : t(block === 'self' ? 'admins.revoke.self' : 'admins.revoke.last')
            }
            aria-label={t('admins.revoke.row', { name: adminLabel(admin) })}
            onClick={() => {
              setNotice(null);
              setPending(admin);
            }}
            className={`${ROW_BUTTON} ${block === null ? 'text-danger' : ''}`}
          >
            {t('admins.revoke')}
          </button>
        );
      },
      skeleton: 'w-14',
    },
  ];

  return (
    <div className="pb-4">
      <h1 className="mb-1 text-lg font-semibold">{t('admins.title')}</h1>
      <p className="mb-4 text-sm text-text-secondary">{t('admins.intro')}</p>

      <GrantForm onGranted={setNotice} />

      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-text-secondary">
          {notice}
        </p>
      )}

      <div className="mt-4">
        {query.isError ? (
          <EmptyState
            kind="error"
            message={t('admins.loadFailed')}
            action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
          />
        ) : query.isSuccess && admins.length === 0 ? (
          <EmptyState kind="empty" message={t('admins.empty')} />
        ) : (
          <section className="rounded-panel border border-hairline bg-panel-bg">
            <DataTable
              caption={t('admins.title')}
              columns={columns}
              rows={admins}
              rowKey={(admin) => admin.userId}
              sort={null}
              onSort={() => undefined}
              loading={query.isPending}
              skeletonRows={3}
            />
          </section>
        )}
      </div>

      {pending !== null && (
        <RevokeDialog
          key={pending.userId}
          admin={pending}
          onClose={() => setPending(null)}
          onDone={(message) => {
            setNotice(message);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}
