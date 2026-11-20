import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { BannedTermDto } from '@chat/contract/api/admin';
import { ApiResultError } from '@admin/api/errors';
import {
  useAddTermMutation,
  useBannedTermsQuery,
  useRemoveTermMutation,
  useRenameTermMutation,
} from '@admin/modules/bannedTerms/hooks/useBannedTerms';
import {
  DEFAULT_LIMITS,
  classifyTermError,
  customCount,
  filterTerms,
  isLocked,
  validateTerm,
} from '@admin/modules/bannedTerms/model/terms';
import type { Limits, TermErrorKind, TermProblem } from '@admin/modules/bannedTerms/model/terms';
import { useI18n } from '@admin/shared/i18n';
import type { MessageKey } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { Dialog } from '@admin/shared/ui/Dialog';
import { EmptyState } from '@admin/shared/ui/EmptyState';

const ROW_BUTTON =
  'rounded-field border border-hairline px-3 py-1 text-xs font-medium hover:bg-surface-hover pointer-coarse:min-h-tap pointer-coarse:px-4 pointer-coarse:text-sm disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent';
const BADGE = 'inline-block rounded-field px-2 py-0.5 text-xs font-medium';
const INPUT =
  'block w-full rounded-field border bg-panel-bg px-3 py-2 text-base text-text-primary pointer-coarse:min-h-tap';

const PROBLEM = {
  tooShort: 'terms.error.tooShort',
  tooLong: 'terms.error.tooLong',
  duplicate: 'terms.error.duplicate',
  full: 'terms.error.full',
} as const satisfies Record<TermProblem, MessageKey>;

const SERVER_ERROR = {
  invalid: 'terms.error.invalid',
  duplicate: 'terms.error.duplicate',
  notFound: 'terms.error.notFound',
  forbidden: 'terms.error.forbidden',
  rateLimited: 'terms.error.rateLimited',
  generic: 'terms.error.generic',
} as const satisfies Record<TermErrorKind, MessageKey>;

const serverErrorKey = (error: unknown): MessageKey =>
  SERVER_ERROR[error instanceof ApiResultError ? classifyTermError(error.apiError) : 'generic'];

/** Add a term. Checked here first (length, duplicate), then by the server, which has the last word. */
function AddForm({
  items,
  limits,
  onAdded,
}: {
  readonly items: readonly BannedTermDto[];
  readonly limits: Limits;
  readonly onAdded: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useAddTermMutation();
  const formId = useId();
  const [term, setTerm] = useState('');
  const [problem, setProblem] = useState<TermProblem | null>(null);
  const [focusAlert, setFocusAlert] = useState(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const inputId = `${formId}-term`;
  const errorId = `${formId}-error`;

  useEffect(() => {
    if (focusAlert > 0) alertRef.current?.focus();
  }, [focusAlert]);

  const errorKey: MessageKey | null =
    problem !== null ? PROBLEM[problem] : mutation.isError ? serverErrorKey(mutation.error) : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const checked = validateTerm(term, items, limits);
    if ('error' in checked) {
      setProblem(checked.error);
      setFocusAlert((count) => count + 1);
      return;
    }
    setProblem(null);
    mutation.mutate(checked.term, {
      onSuccess: (added) => {
        setTerm('');
        onAdded(t('terms.added', { term: added.term }));
      },
      onError: () => setFocusAlert((count) => count + 1),
    });
  }

  return (
    <form noValidate onSubmit={submit} className="rounded-panel border border-hairline bg-panel-bg p-4">
      <h2 className="text-base font-semibold">{t('terms.add.title')}</h2>
      <p className="mt-1 text-sm text-text-secondary">
        {t('terms.add.hint', { min: limits.minLength, max: limits.maxLength })}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="mb-1 block text-sm font-medium">
            {t('terms.add.label')}
          </label>
          <input
            id={inputId}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setProblem(null);
              if (mutation.isError) mutation.reset();
            }}
            aria-invalid={errorKey === null ? undefined : true}
            aria-describedby={errorKey === null ? undefined : errorId}
            className={`${INPUT} ${errorKey === null ? 'border-hairline' : 'border-danger'}`}
          />
        </div>
        <button
          type="submit"
          aria-disabled={mutation.isPending}
          aria-busy={mutation.isPending}
          className="rounded-field bg-accent px-4 py-2 text-sm font-semibold text-accent-contrast aria-disabled:cursor-wait aria-disabled:opacity-60 sm:mt-6 pointer-coarse:min-h-tap"
        >
          {mutation.isPending ? t('terms.add.working') : t('terms.add.submit')}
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
          {t(errorKey, { min: limits.minLength, max: limits.maxLength, maxTerms: limits.maxTerms })}
        </p>
      )}
    </form>
  );
}

/** The term cell while a row is being renamed: an input with Save and Cancel, Enter and Escape. */
function EditCell({
  row,
  items,
  limits,
  onClose,
  onDone,
}: {
  readonly row: BannedTermDto;
  readonly items: readonly BannedTermDto[];
  readonly limits: Limits;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useRenameTermMutation();
  const [draft, setDraft] = useState(row.term);
  const [problem, setProblem] = useState<TermProblem | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => inputRef.current?.select(), []);

  const errorKey: MessageKey | null =
    problem !== null ? PROBLEM[problem] : mutation.isError ? serverErrorKey(mutation.error) : null;

  function save() {
    if (mutation.isPending) return;
    const checked = validateTerm(draft, items, limits, row.id);
    if ('error' in checked) {
      setProblem(checked.error);
      return;
    }
    if (checked.term === row.term) {
      onClose();
      return;
    }
    mutation.mutate(
      { id: row.id, term: checked.term },
      { onSuccess: (renamed) => onDone(t('terms.renamed', { term: renamed.term })) },
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="text"
          data-testid="term-edit-input"
          aria-label={t('terms.edit.label', { term: row.term })}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={draft}
          disabled={mutation.isPending}
          onChange={(e) => {
            setDraft(e.target.value);
            setProblem(null);
            if (mutation.isError) mutation.reset();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              if (!mutation.isPending) onClose();
            }
          }}
          aria-invalid={errorKey === null ? undefined : true}
          aria-describedby={errorKey === null ? undefined : errorId}
          className={`${INPUT} min-w-40 flex-1 py-1 text-sm ${errorKey === null ? 'border-hairline' : 'border-danger'}`}
        />
        <button
          type="button"
          data-testid="term-save"
          disabled={mutation.isPending}
          onClick={save}
          className={`${ROW_BUTTON} bg-accent text-accent-contrast hover:bg-accent`}
        >
          {mutation.isPending ? t('terms.working') : t('terms.save')}
        </button>
        <button type="button" disabled={mutation.isPending} onClick={onClose} className={ROW_BUTTON}>
          {t('terms.cancel')}
        </button>
      </div>
      {errorKey !== null && (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger">
          {t(errorKey, { min: limits.minLength, max: limits.maxLength, maxTerms: limits.maxTerms })}
        </p>
      )}
    </div>
  );
}

/** Confirm deleting a term. Messages already sent are untouched; only new ones stop being checked. */
function DeleteDialog({
  row,
  onClose,
  onDone,
}: {
  readonly row: BannedTermDto;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const { t } = useI18n();
  const mutation = useRemoveTermMutation();
  return (
    <Dialog title={t('terms.delete.title', { term: row.term })} onClose={onClose} busy={mutation.isPending}>
      <p className="mt-2 text-sm text-text-secondary">{t('terms.delete.body')}</p>
      {mutation.isError && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(serverErrorKey(mutation.error))}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={onClose}
          className="rounded-field border border-hairline px-4 py-1.5 text-sm font-medium hover:bg-surface-hover pointer-coarse:min-h-tap disabled:opacity-60"
        >
          {t('terms.cancel')}
        </button>
        <button
          type="button"
          data-testid="term-delete-confirm"
          disabled={mutation.isPending}
          onClick={() =>
            mutation.mutate(row.id, { onSuccess: () => onDone(t('terms.deleted', { term: row.term })) })
          }
          className="rounded-field bg-danger px-4 py-1.5 text-sm font-semibold text-accent-contrast pointer-coarse:min-h-tap disabled:opacity-60"
        >
          {mutation.isPending ? t('terms.working') : t('terms.delete.confirm')}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * The banned-term list (FR-7.1, D-187): a search, an add form, and a table where each editable
 * row renames in place or is deleted after a confirmation. The built-in terms (code, D-116) are
 * listed locked: they are always enforced and cannot be changed here. A new term takes effect in
 * the chat service within about a minute (each instance caches the list for 60 s).
 */
export function BannedTermsPage() {
  const { t, formatDateTime } = useI18n();
  const query = useBannedTermsQuery();
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<BannedTermDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const searchId = useId();

  const items = query.data?.items ?? [];
  const limits = query.data?.limits ?? DEFAULT_LIMITS;
  const shown = filterTerms(items, search);

  const done = (message: string) => {
    setNotice(message);
    setEditingId(null);
    setDeleting(null);
  };

  type Key = 'term' | 'kind' | 'updated' | 'actions';
  const columns: Column<BannedTermDto, Key>[] = [
    {
      key: 'term',
      header: t('terms.col.term'),
      cell: (row) =>
        row.id === editingId ? (
          <EditCell
            key={row.id}
            row={row}
            items={items}
            limits={limits}
            onClose={() => setEditingId(null)}
            onDone={done}
          />
        ) : (
          <span className="font-medium">{row.term}</span>
        ),
      cellClass: 'max-w-96',
      skeleton: 'w-32',
    },
    {
      key: 'kind',
      header: t('terms.col.kind'),
      cell: (row) =>
        isLocked(row) ? (
          <span
            data-testid="term-builtin"
            title={t('terms.builtin.hint')}
            className={`${BADGE} bg-surface-hover text-text-secondary`}
          >
            {t('terms.builtin')}
          </span>
        ) : (
          <span className={`${BADGE} bg-accent-soft text-accent-fg`}>{t('terms.custom')}</span>
        ),
      skeleton: 'w-16',
    },
    {
      key: 'updated',
      header: t('terms.col.updated'),
      cell: (row) => (row.updatedAt === null ? '—' : formatDateTime(row.updatedAt)),
      cellClass: 'whitespace-nowrap text-text-secondary',
      skeleton: 'w-28',
    },
    {
      key: 'actions',
      header: t('terms.col.actions'),
      align: 'right',
      actions: true,
      cell: (row) => {
        const locked = isLocked(row);
        const title = locked ? t('terms.builtin.hint') : undefined;
        return (
          <span className="flex justify-end gap-1">
            <button
              type="button"
              data-testid="term-edit"
              disabled={locked || row.id === editingId}
              title={title}
              aria-label={t('terms.edit.row', { term: row.term })}
              onClick={() => {
                setNotice(null);
                setEditingId(row.id);
              }}
              className={ROW_BUTTON}
            >
              {t('terms.edit')}
            </button>
            <button
              type="button"
              data-testid="term-delete"
              disabled={locked}
              title={title}
              aria-label={t('terms.delete.row', { term: row.term })}
              onClick={() => {
                setNotice(null);
                setDeleting(row);
              }}
              className={`${ROW_BUTTON} ${locked ? '' : 'text-danger'}`}
            >
              {t('terms.delete')}
            </button>
          </span>
        );
      },
      skeleton: 'w-24',
    },
  ];

  return (
    <div className="pb-4">
      <h1 className="mb-1 text-lg font-semibold">{t('terms.title')}</h1>
      <p className="mb-1 text-sm text-text-secondary">{t('terms.intro')}</p>
      <p className="mb-4 text-sm text-text-secondary">{t('terms.delay')}</p>

      <AddForm items={items} limits={limits} onAdded={setNotice} />

      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-text-secondary">
          {notice}
        </p>
      )}

      <div className="mt-4">
        <label htmlFor={searchId} className="sr-only">
          {t('terms.search.label')}
        </label>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <input
            id={searchId}
            type="search"
            value={search}
            placeholder={t('terms.search.placeholder')}
            onChange={(e) => setSearch(e.target.value)}
            className="block w-full max-w-sm rounded-field border border-hairline bg-panel-bg px-3 py-1.5 text-sm pointer-coarse:min-h-tap"
          />
          {query.isSuccess && (
            <span className="text-xs text-text-secondary">
              {t('terms.count', { count: customCount(items), max: limits.maxTerms })}
            </span>
          )}
        </div>
        {query.isError ? (
          <EmptyState
            kind="error"
            message={t('terms.loadFailed')}
            action={{ label: t('table.retry'), onClick: () => void query.refetch() }}
          />
        ) : query.isSuccess && shown.length === 0 ? (
          <EmptyState kind="empty" message={t('terms.search.none', { query: search.trim() })} />
        ) : (
          <section className="rounded-panel border border-hairline bg-panel-bg">
            <DataTable
              caption={t('terms.title')}
              columns={columns}
              rows={shown}
              rowKey={(row) => row.id}
              sort={null}
              onSort={() => undefined}
              loading={query.isPending}
              skeletonRows={4}
            />
          </section>
        )}
      </div>

      {deleting !== null && (
        <DeleteDialog key={deleting.id} row={deleting} onClose={() => setDeleting(null)} onDone={done} />
      )}
    </div>
  );
}
