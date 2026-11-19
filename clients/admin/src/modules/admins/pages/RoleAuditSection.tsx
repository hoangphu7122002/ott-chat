import { useState } from 'react';
import type { RoleAuditEntryDto } from '@identity/contract/api/admin';
import { useRoleAuditQuery } from '@admin/modules/admins/hooks/useAdmins';
import {
  auditKind,
  auditRole,
  currentCursor,
  firstAuditPage,
  newerPage,
  olderPage,
  OPERATOR_ACTOR_ID,
} from '@admin/modules/admins/model/admins';
import type { AuditKind } from '@admin/modules/admins/model/admins';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { EmptyState } from '@admin/shared/ui/EmptyState';

const ACTION_LABEL = {
  granted: 'audit.action.granted',
  revoked: 'audit.action.revoked',
  refused: 'audit.action.refused',
} as const satisfies Record<AuditKind, MessageKey>;

const PAGER_BUTTON =
  'rounded-field border border-hairline px-3 py-1 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:cursor-not-allowed disabled:opacity-50';

/** Recent role changes from `identity.admin_audit` (D-161), newest first, read only, a page at a time. */
export function RoleAuditSection() {
  const { t, formatDateTime } = useI18n();
  const [pager, setPager] = useState(firstAuditPage);
  const query = useRoleAuditQuery(currentCursor(pager));
  const items = query.data?.items ?? [];
  const nextCursor = query.data?.nextCursor ?? null;

  const who = (id: string, email: string | null) =>
    id === OPERATOR_ACTOR_ID ? t('audit.operator') : (email ?? t('audit.unknown'));

  type Key = 'at' | 'actor' | 'action' | 'target';
  const columns: readonly Column<RoleAuditEntryDto, Key>[] = [
    {
      key: 'at',
      header: t('audit.col.at'),
      cell: (row) => formatDateTime(row.at),
      cellClass: 'whitespace-nowrap text-text-secondary',
      skeleton: 'w-28',
    },
    {
      key: 'actor',
      header: t('audit.col.actor'),
      cell: (row) => who(row.actorId, row.actorEmail),
      cellClass: 'max-w-56 truncate',
      skeleton: 'w-32',
    },
    {
      key: 'action',
      header: t('audit.col.action'),
      cell: (row) =>
        t(ACTION_LABEL[auditKind(row)], { role: auditRole(row), reason: row.reason ?? '' }),
      skeleton: 'w-24',
    },
    {
      key: 'target',
      header: t('audit.col.target'),
      cell: (row) => who(row.targetId, row.targetEmail),
      cellClass: 'max-w-56 truncate text-text-secondary',
      skeleton: 'w-32',
    },
  ];

  return (
    <section className="mt-8" data-testid="role-audit">
      <h2 className="mb-1 text-base font-semibold">{t('audit.title')}</h2>
      <p className="mb-3 text-sm text-text-secondary">{t('audit.intro')}</p>
      {query.isError ? (
        <EmptyState
          kind="error"
          message={t('audit.loadFailed')}
          action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
        />
      ) : query.isSuccess && items.length === 0 && pager.cursors.length === 1 ? (
        <EmptyState kind="empty" message={t('audit.empty')} />
      ) : (
        <div className="rounded-panel border border-hairline bg-panel-bg">
          <DataTable
            caption={t('audit.title')}
            columns={columns}
            rows={items}
            rowKey={(row) => row.id}
            sort={null}
            onSort={() => undefined}
            loading={query.isPending}
            skeletonRows={3}
          />
        </div>
      )}
      <div className="mt-2 flex items-center justify-end gap-2 text-sm text-text-secondary">
        <span>{t('audit.page', { n: pager.cursors.length })}</span>
        <button
          type="button"
          className={PAGER_BUTTON}
          disabled={pager.cursors.length <= 1 || query.isFetching}
          onClick={() => setPager(newerPage)}
        >
          {t('audit.newer')}
        </button>
        <button
          type="button"
          className={PAGER_BUTTON}
          disabled={nextCursor === null || query.isFetching}
          onClick={() => setPager((p) => olderPage(p, nextCursor))}
        >
          {t('audit.older')}
        </button>
      </div>
    </section>
  );
}
