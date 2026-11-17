import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModerationEntryDto } from '@chat/contract/api/admin';
import { EntryDetails } from '@admin/modules/moderation/components/EntryDetails';
import { RejectDialog } from '@admin/modules/moderation/components/RejectDialog';
import { ShortcutHelp } from '@admin/modules/moderation/components/ShortcutHelp';
import { useModerationQuery } from '@admin/modules/moderation/hooks/useModeration';
import { useReviews } from '@admin/modules/moderation/hooks/useReviews';
import {
  conversationLabel,
  flattenModerationPages,
  isLongText,
} from '@admin/modules/moderation/model/entries';
import { resolveShortcut } from '@admin/modules/moderation/model/shortcuts';
import { nextPendingId, reviewState, stepId } from '@admin/modules/moderation/model/triage';
import type { Decision, RejectReason, Review, Snapshot } from '@admin/modules/moderation/model/triage';
import {
  MODERATION_PARAM,
  REVIEW_FILTERS,
  hasModerationFilters,
  parseModerationView,
  reasonsOf,
  viewEntries,
} from '@admin/modules/moderation/model/view';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { TableFooter } from '@admin/shared/table/TableFooter';
import { formatSort } from '@admin/shared/table/sort';
import { EmptyState } from '@admin/shared/ui/EmptyState';
import { FilterChips } from '@admin/shared/ui/FilterChips';
import { SelectField } from '@admin/shared/ui/SelectField';
import { UndoToast } from '@admin/shared/ui/UndoToast';
import { useUrlParams, useUrlText } from '@admin/shared/url/useUrlParams';

const SEARCH_DEBOUNCE_MS = 250;

const REVIEW_LABEL = {
  pending: 'moderation.review.pending',
  approved: 'moderation.review.approved',
  rejected: 'moderation.review.rejected',
} as const satisfies Record<(typeof REVIEW_FILTERS)[number], MessageKey>;

type ColumnKey = 'select' | 'time' | 'sender' | 'conversation' | 'reason' | 'text' | 'review' | 'actions';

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
          className="mt-1 inline-flex min-h-tap items-center text-xs font-medium text-accent-fg hover:underline pointer-fine:min-h-0"
        >
          {open ? t('moderation.collapse') : t('moderation.expand')}
        </button>
      )}
    </div>
  );
}

function ReviewBadge({ review }: { readonly review: Review | undefined }) {
  const { t } = useI18n();
  const state = review?.decision ?? 'pending';
  // A symbol and a word, never colour alone.
  const mark = state === 'approved' ? '✓ ' : state === 'rejected' ? '✕ ' : '';
  const tone =
    state === 'approved'
      ? 'bg-accent-soft text-accent-strong'
      : state === 'rejected'
        ? 'bg-danger/10 text-danger'
        : 'bg-surface-hover text-text-secondary';
  return (
    <span className={`inline-block whitespace-nowrap rounded-field px-2 py-0.5 text-xs font-medium ${tone}`}>
      <span aria-hidden="true">{mark}</span>
      {t(REVIEW_LABEL[state])}
    </span>
  );
}

interface Toast {
  readonly id: number;
  readonly message: string;
  readonly undo: Snapshot;
}

const BUTTON =
  'whitespace-nowrap rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm';

/**
 * The messages moderation retracted (FR-7.2), newest first, a page at a time,
 * with a reviewer's triage on top.
 *
 * Approve ("the removal was right") and reject ("it was not", with a reason) are
 * kept in this browser: the API is read-only, so nothing is sent. The page says
 * so. Batch actions loop client-side over the selection because there is no
 * server call to batch.
 *
 * Keyboard: A approve, R reject, J/K or arrows move, X select, E details, U undo.
 * Deciding moves on to the next unreviewed entry; the last action can be undone
 * from the toast.
 */
export function ModerationPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const query = useModerationQuery();
  const { reviews, apply, undo } = useReviews();
  const { params, update } = useUrlParams();
  const search = useUrlText(MODERATION_PARAM.q, SEARCH_DEBOUNCE_MS);
  const view = parseModerationView(params);

  const loaded = useMemo(() => flattenModerationPages(query.data?.pages ?? []), [query.data]);
  const rows = useMemo(
    () => viewEntries(loaded, view, reviews),
    [loaded, reviews, view.q, view.reason, view.review, view.sort?.key, view.sort?.dir],
  );
  const reasons = useMemo(() => reasonsOf(loaded), [loaded]);
  const viewIds = useMemo(() => rows.map((row) => row.messageId), [rows]);
  const filtered = hasModerationFilters(view);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [rejectFor, setRejectFor] = useState<readonly string[] | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [announce, setAnnounce] = useState('');
  const toastCounter = useRef(0);
  const tableBox = useRef<HTMLElement>(null);

  const active = activeId !== null && viewIds.includes(activeId) ? activeId : null;
  const selectedVisible = viewIds.filter((id) => selected.has(id));
  const targets = selectedVisible.length > 0 ? selectedVisible : active !== null ? [active] : [];

  const toggle = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const decide = (ids: readonly string[], decision: Decision, reason?: RejectReason) => {
    if (ids.length === 0) return;
    const advance = nextPendingId(viewIds, reviews, active, new Set(ids));
    const review: Review = {
      decision,
      at: new Date().toISOString(),
      ...(reason === undefined ? {} : { reason }),
    };
    const snapshot = apply(ids, review);
    setSelected((current) => new Set([...current].filter((id) => !ids.includes(id))));
    if (advance !== null) setActiveId(advance);
    const changed = Object.keys(snapshot).length;
    if (changed > 0) {
      toastCounter.current += 1;
      setToast({
        id: toastCounter.current,
        message: t(decision === 'approved' ? 'moderation.done.approved' : 'moderation.done.rejected', {
          count: formatNumber(changed),
        }),
        undo: snapshot,
      });
    }
  };

  const undoLast = () => {
    if (toast === null) return;
    undo(toast.undo);
    setToast(null);
    setAnnounce(t('moderation.undone'));
  };

  const dismissToast = useCallback(() => setToast(null), []);

  // One window listener for the page's life; it reads this render's closures through a ref.
  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    const action = resolveShortcut(event, rejectFor === null);
    if (action === null) return;
    switch (action) {
      case 'approve':
        decide(targets, 'approved');
        break;
      case 'reject':
        if (targets.length > 0) setRejectFor(targets);
        break;
      case 'next':
        setActiveId(stepId(viewIds, active, 1));
        break;
      case 'prev':
        setActiveId(stepId(viewIds, active, -1));
        break;
      case 'select':
        if (active !== null) setSelected((current) => toggle(current, active));
        break;
      case 'details':
        if (active !== null) setExpanded((current) => toggle(current, active));
        break;
      case 'undo':
        undoLast();
        break;
      case 'clear':
        setSelected(new Set());
        break;
      case 'help':
        setHelpOpen((open) => !open);
        break;
    }
    event.preventDefault();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // Keep the entry the keyboard is on in view.
  useEffect(() => {
    if (active === null) return;
    const row = tableBox.current?.querySelector(`[data-row-id="${CSS.escape(active)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const clearFilters = () => {
    search.clear();
    update({ [MODERATION_PARAM.reason]: null, [MODERATION_PARAM.review]: null });
  };

  const chips = [
    ...(view.q === ''
      ? []
      : [{ id: 'q', label: t('filter.field', { field: t('filter.search'), value: view.q }) }]),
    ...(view.reason === ''
      ? []
      : [
          {
            id: 'reason',
            label: t('filter.field', { field: t('moderation.filter.reason'), value: view.reason }),
          },
        ]),
    ...(view.review === undefined
      ? []
      : [
          {
            id: 'review',
            label: t('filter.field', {
              field: t('moderation.filter.review'),
              value: t(REVIEW_LABEL[view.review]),
            }),
          },
        ]),
  ];

  const allSelected = viewIds.length > 0 && viewIds.every((id) => selected.has(id));
  const someSelected = selectedVisible.length > 0 && !allSelected;

  const columns: readonly Column<ModerationEntryDto, ColumnKey>[] = [
    {
      key: 'select',
      header: (
        <input
          type="checkbox"
          aria-label={t('moderation.selectAll')}
          checked={allSelected}
          ref={(element) => {
            if (element !== null) element.indeterminate = someSelected;
          }}
          onChange={() => setSelected(allSelected ? new Set() : new Set(viewIds))}
          className="h-4 w-4 pointer-coarse:h-6 pointer-coarse:w-6"
        />
      ),
      label: t('moderation.selectAll'),
      actions: true,
      cell: (entry) => (
        <input
          type="checkbox"
          aria-label={t('moderation.selectRow', { name: entry.senderName })}
          checked={selected.has(entry.messageId)}
          onChange={() => setSelected((current) => toggle(current, entry.messageId))}
          className="h-4 w-4 pointer-coarse:h-6 pointer-coarse:w-6"
        />
      ),
      skeleton: 'w-4',
    },
    {
      key: 'time',
      header: t('moderation.col.time'),
      sortable: true,
      firstDir: 'desc',
      cell: (entry) => formatDateTime(entry.retractedAt),
      cellClass: 'whitespace-nowrap text-text-secondary',
      skeleton: 'w-28',
    },
    {
      key: 'sender',
      header: t('moderation.col.sender'),
      sortable: true,
      cell: (entry) => entry.senderName,
      cellClass: 'max-w-40 truncate',
      skeleton: 'w-24',
    },
    {
      key: 'conversation',
      header: t('moderation.col.conversation'),
      sortable: true,
      cell: (entry) => conversationLabel(entry) ?? t('moderation.direct'),
      cellClass: 'max-w-48 truncate',
      skeleton: 'w-28',
    },
    {
      key: 'reason',
      header: t('moderation.col.reason'),
      sortable: true,
      cell: (entry) => entry.reason,
      cellClass: 'max-w-48',
      skeleton: 'w-20',
    },
    {
      key: 'text',
      header: t('moderation.col.text'),
      block: true,
      cell: (entry) => <OriginalText body={entry.body} />,
      cellClass: 'max-w-md',
      // Narrow on purpose: the skeleton cells' widths add up to the table's minimum
      // width, and at 1024px (where `lg:` starts) 48 made the loading table wider
      // than its card and the page scrolled sideways until the rows arrived.
      skeleton: 'w-24',
    },
    {
      key: 'review',
      header: t('moderation.col.review'),
      sortable: true,
      cell: (entry) => <ReviewBadge review={reviews[entry.messageId]} />,
      skeleton: 'w-20',
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('moderation.col.review')}</span>,
      label: t('moderation.col.review'),
      actions: true,
      cell: (entry) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <button type="button" onClick={() => decide([entry.messageId], 'approved')} className={BUTTON}>
            {t('moderation.approve')}
          </button>
          <button type="button" onClick={() => setRejectFor([entry.messageId])} className={BUTTON}>
            {t('moderation.reject')}
          </button>
          <button
            type="button"
            aria-expanded={expanded.has(entry.messageId)}
            onClick={() => setExpanded((current) => toggle(current, entry.messageId))}
            className={BUTTON}
          >
            {expanded.has(entry.messageId) ? t('moderation.hideDetails') : t('moderation.details')}
          </button>
        </div>
      ),
      skeleton: 'w-32',
    },
  ];

  return (
    <div className="pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{t('moderation.title')}</h1>
        <ShortcutHelp open={helpOpen} onOpenChange={setHelpOpen} />
      </div>

      <p className="mb-3 text-xs text-text-muted">{t('moderation.localNote')}</p>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search.text}
          onChange={(event) => search.setText(event.target.value)}
          aria-label={t('moderation.search')}
          placeholder={t('moderation.search')}
          className="w-full rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap sm:max-w-xs"
        />
        <SelectField
          label={t('moderation.filter.reason')}
          value={view.reason}
          onChange={(value) => update({ [MODERATION_PARAM.reason]: value })}
          anyLabel={t('moderation.filter.reasonAny')}
          options={reasons.map((reason) => ({ value: reason, label: reason }))}
        />
        <SelectField
          label={t('moderation.filter.review')}
          value={view.review ?? ''}
          onChange={(value) => update({ [MODERATION_PARAM.review]: value })}
          anyLabel={t('moderation.filter.reviewAny')}
          options={REVIEW_FILTERS.map((value) => ({ value, label: t(REVIEW_LABEL[value]) }))}
        />
      </div>

      <FilterChips
        chips={chips}
        onRemove={(id) =>
          id === 'q'
            ? search.clear()
            : update({ [id === 'reason' ? MODERATION_PARAM.reason : MODERATION_PARAM.review]: null })
        }
        onClear={clearFilters}
      />

      {selectedVisible.length > 0 && (
        <section
          role="region"
          aria-label={t('moderation.batch.landmark')}
          className="mb-3 flex flex-wrap items-center gap-2 rounded-panel border border-hairline bg-accent-soft px-3 py-2"
        >
          <p className="mr-auto text-sm font-medium">
            {t('moderation.batch.selected', { count: formatNumber(selectedVisible.length) })}
          </p>
          <button type="button" onClick={() => decide(selectedVisible, 'approved')} className={BUTTON}>
            {t('moderation.approve')}
          </button>
          <button type="button" onClick={() => setRejectFor(selectedVisible)} className={BUTTON}>
            {t('moderation.reject')}
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className={BUTTON}>
            {t('moderation.batch.clear')}
          </button>
        </section>
      )}

      {query.isError && !query.isFetchNextPageError ? (
        <EmptyState
          kind="error"
          message={t('moderation.loadFailed')}
          action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
        />
      ) : query.isSuccess && loaded.length === 0 ? (
        <EmptyState kind="empty" message={t('moderation.empty')} />
      ) : query.isSuccess && rows.length === 0 ? (
        <EmptyState
          kind="filtered"
          message={t('table.emptyFiltered')}
          action={{ label: t('table.clearFilters'), onClick: clearFilters }}
        />
      ) : (
        <section ref={tableBox} className="rounded-panel border border-hairline bg-panel-bg">
          <DataTable
            caption={t('moderation.title')}
            columns={columns}
            rows={rows}
            rowKey={(entry) => entry.messageId}
            sort={view.sort}
            onSort={(next) => update({ [MODERATION_PARAM.sort]: formatSort(next) })}
            loading={query.isPending}
            rowClass={(entry) => (entry.messageId === active ? 'bg-accent-soft' : '')}
            rowProps={(entry) => ({
              'data-row-id': entry.messageId,
              'aria-current': entry.messageId === active ? 'true' : undefined,
              'data-review': reviewState(reviews, entry.messageId),
            })}
            onRowClick={(entry) => setActiveId(entry.messageId)}
            renderExpanded={(entry) =>
              expanded.has(entry.messageId) ? (
                <EntryDetails entry={entry} loaded={loaded} review={reviews[entry.messageId]} />
              ) : null
            }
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
                loadMore: t('moderation.loadMore'),
                loadingMore: t('moderation.loadingMore'),
                loadMoreFailed: t('moderation.loadMoreFailed'),
              }}
            />
          )}
        </section>
      )}

      {rejectFor !== null && (
        <RejectDialog
          count={rejectFor.length}
          onCancel={() => setRejectFor(null)}
          onConfirm={(reason) => {
            decide(rejectFor, 'rejected', reason);
            setRejectFor(null);
          }}
        />
      )}

      {toast !== null && (
        <UndoToast key={toast.id} message={toast.message} onUndo={undoLast} onDismiss={dismissToast} />
      )}
      <p role="status" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
