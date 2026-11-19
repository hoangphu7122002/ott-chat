import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminEntryDto, AdminMeDto, AdminRole } from '@identity/contract/api/admin';
import { ApiResultError } from '@admin/api/errors';
import {
  useAdminsQuery,
  useGrantAdminMutation,
  useRevokeAdminMutation,
  useSetRolesMutation,
} from '@admin/modules/admins/hooks/useAdmins';
import {
  adminLabel,
  classifyChangeError,
  classifyGrantError,
  editableRoles,
  filterAdmins,
  nextRoles,
  rolesChanged,
  rowBlock,
  validateGrantEmail,
} from '@admin/modules/admins/model/admins';
import type { ChangeErrorKind, GrantErrorKind, RowBlock } from '@admin/modules/admins/model/admins';
import { RoleAuditSection } from '@admin/modules/admins/pages/RoleAuditSection';
import { useAuth } from '@admin/modules/auth/AuthProvider';
import { can } from '@admin/modules/auth/model/access';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { Dialog } from '@admin/shared/ui/Dialog';
import { EmptyState } from '@admin/shared/ui/EmptyState';

const ROW_BUTTON =
  'rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent';
const BADGE = 'inline-block rounded-field px-2 py-0.5 text-xs font-medium';

export const ROLE_LABEL = {
  admin: 'admins.role.admin',
  superadmin: 'admins.role.superadmin',
} as const satisfies Record<AdminRole, MessageKey>;

const GRANT_ERROR = {
  invalid: 'admins.error.invalid',
  noAccount: 'admins.error.noAccount',
  superadmin: 'admins.error.superadmin',
  forbidden: 'admins.error.forbidden',
  rateLimited: 'admins.error.rateLimited',
  generic: 'admins.error.generic',
} as const satisfies Record<GrantErrorKind, MessageKey>;

const CHANGE_ERROR = {
  superadmin: 'admins.error.superadmin',
  self: 'admins.error.self',
  notFound: 'admins.error.notFound',
  forbidden: 'admins.error.forbidden',
  rateLimited: 'admins.error.rateLimited',
  generic: 'admins.error.generic',
} as const satisfies Record<ChangeErrorKind, MessageKey>;

const BLOCK_REASON = {
  noPermission: 'admins.readOnly',
  superadmin: 'admins.block.superadmin',
  self: 'admins.block.self',
} as const satisfies Record<RowBlock, MessageKey>;

const changeFailure = (error: unknown): ChangeErrorKind =>
  error instanceof ApiResultError ? classifyChangeError(error.apiError) : 'generic';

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

function DialogButtons({
  busy,
  onCancel,
  confirm,
}: {
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly confirm: {
    readonly label: string;
    readonly danger: boolean;
    readonly disabled?: boolean;
    readonly onClick: () => void;
  };
}) {
  const { t } = useI18n();
  return (
    <div className="mt-5 flex flex-wrap justify-end gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
      >
        {t('admins.cancel')}
      </button>
      <button
        type="button"
        disabled={busy || confirm.disabled === true}
        onClick={confirm.onClick}
        className={`rounded-field px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60 ${
          confirm.danger ? 'bg-danger' : 'bg-accent'
        }`}
      >
        {busy ? t('admins.working') : confirm.label}
      </button>
    </div>
  );
}

/** Confirm removing the admin role. The account stays; only the grant ends (D-161). */
function RemoveDialog({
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

  return (
    <Dialog title={t('admins.remove.title', { name })} onClose={onClose} busy={mutation.isPending}>
      <p className="mt-2 text-sm text-text-secondary">{t('admins.remove.body', { email: admin.email })}</p>
      {mutation.isError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(CHANGE_ERROR[changeFailure(mutation.error)])}
        </p>
      )}
      <DialogButtons
        busy={mutation.isPending}
        onCancel={onClose}
        confirm={{
          label: t('admins.remove.confirm'),
          danger: true,
          onClick: () =>
            mutation.mutate(admin.userId, { onSuccess: () => onDone(t('admins.removed', { name })) }),
        }}
      />
    </Dialog>
  );
}

/** Choose the roles a person holds, among those the caller may grant. Save is the confirmation. */
function EditRolesDialog({
  admin,
  me,
  onClose,
  onDone,
}: {
  readonly admin: AdminEntryDto;
  readonly me: AdminMeDto;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useSetRolesMutation();
  const name = adminLabel(admin);
  const offered = editableRoles(me);
  const [chosen, setChosen] = useState<ReadonlySet<AdminRole>>(
    () => new Set(admin.roles.map((grant) => grant.role).filter((role) => offered.includes(role))),
  );
  const roles = nextRoles(chosen, me);
  const changed = rolesChanged(admin, roles, me);

  const toggle = (role: AdminRole) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(role)) next.delete(role);
      else next.add(role);
      return next;
    });

  return (
    <Dialog title={t('admins.edit.title', { name })} onClose={onClose} busy={mutation.isPending}>
      <p className="mt-2 text-sm text-text-secondary">{t('admins.edit.body', { email: admin.email })}</p>
      <fieldset className="mt-3 flex flex-col gap-2">
        <legend className="sr-only">{t('admins.col.roles')}</legend>
        {offered.map((role) => (
          <label key={role} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid={`role-${role}`}
              checked={chosen.has(role)}
              disabled={mutation.isPending}
              onChange={() => toggle(role)}
            />
            {t(ROLE_LABEL[role])}
          </label>
        ))}
      </fieldset>
      {roles.length === 0 && changed && (
        <p className="mt-3 text-sm font-medium text-danger">
          {t('admins.edit.none', { email: admin.email })}
        </p>
      )}
      {mutation.isError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(CHANGE_ERROR[changeFailure(mutation.error)])}
        </p>
      )}
      <DialogButtons
        busy={mutation.isPending}
        onCancel={onClose}
        confirm={{
          label: t('admins.edit.save'),
          danger: roles.length === 0,
          disabled: !changed,
          onClick: () =>
            mutation.mutate(
              { userId: admin.userId, roles },
              {
                onSuccess: ({ admin: after }) =>
                  onDone(t(after === null ? 'admins.editedNone' : 'admins.edited', { name })),
              },
            ),
        }}
      />
    </Dialog>
  );
}

type Pending = { readonly kind: 'edit' | 'remove'; readonly admin: AdminEntryDto };

/**
 * Who manages the system (D-154, D-161): each person with their role badges, a
 * search, and — for a caller with `roles.manage` — add by email, Edit roles and
 * Remove, each confirmed first. A superadmin row and your own row offer neither
 * (the server refuses them too). Below, for `audit.view`, the recent role changes.
 */
export function AdminsPage() {
  const { t, formatDateTime } = useI18n();
  const { state } = useAuth();
  const me: AdminMeDto | null = state.status === 'admin' ? state.me : null;
  const manage = me !== null && can(me, 'roles.manage');
  const query = useAdminsQuery();
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const searchId = useId();

  const admins = query.data?.items ?? [];
  const shown = filterAdmins(admins, search);
  const open = (kind: Pending['kind'], admin: AdminEntryDto) => {
    setNotice(null);
    setPending({ kind, admin });
  };

  type Key = 'actions' | 'name' | 'email' | 'roles' | 'since' | 'grantedBy';
  const columns: Column<AdminEntryDto, Key>[] = [
    {
      key: 'name',
      header: t('admins.col.name'),
      cell: (admin) => (
        <>
          {adminLabel(admin)}
          {admin.userId === me?.userId && (
            <span className={`ml-2 ${BADGE} bg-accent-soft text-accent-fg`}>{t('admins.you')}</span>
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
      key: 'roles',
      header: t('admins.col.roles'),
      cell: (admin) => (
        <span className="flex flex-wrap gap-1">
          {admin.roles.map((grant) => (
            <span
              key={grant.role}
              data-testid="role-badge"
              title={t('admins.role.grant', {
                role: t(ROLE_LABEL[grant.role]),
                at: formatDateTime(grant.since),
                by: grant.grantedByEmail ?? t('admins.grantedByHand'),
              })}
              className={`${BADGE} ${grant.role === 'superadmin' ? 'bg-danger/10 text-danger' : 'bg-accent-soft text-accent-fg'}`}
            >
              {t(ROLE_LABEL[grant.role])}
            </span>
          ))}
        </span>
      ),
      skeleton: 'w-20',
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
  ];
  if (manage && me !== null) {
    columns.push({
      key: 'actions',
      header: t('admins.col.actions'),
      align: 'right',
      actions: true,
      cell: (admin) => {
        const block = rowBlock(admin, me);
        const title = block === null ? undefined : t(BLOCK_REASON[block]);
        const holdsAdmin = admin.roles.some((grant) => grant.role === 'admin');
        return (
          <span className="flex justify-end gap-1">
            <button
              type="button"
              data-testid="admin-edit"
              disabled={block !== null}
              title={title}
              aria-label={t('admins.edit.row', { name: adminLabel(admin) })}
              onClick={() => open('edit', admin)}
              className={ROW_BUTTON}
            >
              {t('admins.edit')}
            </button>
            <button
              type="button"
              data-testid="admin-remove"
              disabled={block !== null || !holdsAdmin}
              title={title}
              aria-label={t('admins.remove.row', { name: adminLabel(admin) })}
              onClick={() => open('remove', admin)}
              className={`${ROW_BUTTON} ${block === null && holdsAdmin ? 'text-danger' : ''}`}
            >
              {t('admins.remove')}
            </button>
          </span>
        );
      },
      skeleton: 'w-24',
    });
  }

  const done = (message: string) => {
    setNotice(message);
    setPending(null);
  };

  return (
    <div className="pb-4">
      <h1 className="mb-1 text-lg font-semibold">{t('admins.title')}</h1>
      <p className="mb-4 text-sm text-text-secondary">{t('admins.intro')}</p>

      {manage ? (
        <GrantForm onGranted={setNotice} />
      ) : (
        <p className="text-sm text-text-secondary">{t('admins.readOnly')}</p>
      )}

      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-text-secondary">
          {notice}
        </p>
      )}

      <div className="mt-4">
        <label htmlFor={searchId} className="sr-only">
          {t('admins.search.label')}
        </label>
        <input
          id={searchId}
          type="search"
          value={search}
          placeholder={t('admins.search.placeholder')}
          onChange={(e) => setSearch(e.target.value)}
          className="mb-2 block w-full max-w-sm rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap"
        />
        {query.isError ? (
          <EmptyState
            kind="error"
            message={t('admins.loadFailed')}
            action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
          />
        ) : query.isSuccess && admins.length === 0 ? (
          <EmptyState kind="empty" message={t('admins.empty')} />
        ) : query.isSuccess && shown.length === 0 ? (
          <EmptyState kind="empty" message={t('admins.search.none', { query: search.trim() })} />
        ) : (
          <section className="rounded-panel border border-hairline bg-panel-bg">
            <DataTable
              caption={t('admins.title')}
              columns={columns}
              rows={shown}
              rowKey={(admin) => admin.userId}
              sort={null}
              onSort={() => undefined}
              loading={query.isPending}
              skeletonRows={3}
            />
          </section>
        )}
      </div>

      {me !== null && can(me, 'audit.view') && <RoleAuditSection />}

      {pending !== null && me !== null && pending.kind === 'remove' && (
        <RemoveDialog
          key={pending.admin.userId}
          admin={pending.admin}
          onClose={() => setPending(null)}
          onDone={done}
        />
      )}
      {pending !== null && me !== null && pending.kind === 'edit' && (
        <EditRolesDialog
          key={pending.admin.userId}
          admin={pending.admin}
          me={me}
          onClose={() => setPending(null)}
          onDone={done}
        />
      )}
    </div>
  );
}
