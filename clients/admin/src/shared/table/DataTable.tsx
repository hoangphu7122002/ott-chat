import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { useI18n } from '@admin/shared/i18n';
import { Skeleton } from '@admin/shared/ui/Skeleton';
import { ariaSortOf, nextSort } from './sort';
import type { SortDir, SortState } from './sort';

export interface Column<T, K extends string> {
  readonly key: K;
  /** Header content. A plain string doubles as the card layout's `data-label`. */
  readonly header: ReactNode;
  /** The text used for the card-layout label, the sort picker and the skeleton; defaults to `header` when that is a string. */
  readonly label?: string;
  readonly cell: (row: T) => ReactNode;
  /** Numbers are right-aligned (header and cells), text left. */
  readonly align?: 'left' | 'right';
  readonly sortable?: boolean;
  /** Direction of the first click. Numbers and dates start high-to-low. */
  readonly firstDir?: SortDir;
  readonly cellClass?: string;
  /** A long free-text cell: its label sits above it in the card layout. */
  readonly block?: boolean;
  /** The row's button column: no label in the card layout, right-aligned. */
  readonly actions?: boolean;
  /** Width class of the skeleton bar shown while loading. */
  readonly skeleton?: string;
}

export interface DataTableProps<T, K extends string> {
  readonly columns: readonly Column<T, K>[];
  readonly rows: readonly T[];
  readonly rowKey: (row: T) => string;
  readonly sort: SortState<K> | null;
  readonly onSort: (next: SortState<K> | null) => void;
  /** Draws skeleton rows instead of `rows`. */
  readonly loading?: boolean;
  readonly skeletonRows?: number;
  /** Visually hidden table name for screen readers. */
  readonly caption: string;
  readonly minWidthClass?: string;
  /** Extra attributes/classes for one row (the moderation cursor row, a selected row). */
  readonly rowClass?: (row: T) => string;
  readonly rowProps?: (row: T) => Readonly<Record<`data-${string}` | `aria-${string}`, string | undefined>>;
  readonly onRowClick?: (row: T) => void;
  /** A second line under a row (details). Returning `null` draws nothing. */
  readonly renderExpanded?: (row: T) => ReactNode;
}

const HEAD = 'px-3 py-2 font-medium';

/**
 * The table every admin list uses.
 *
 * - From `lg` the header sticks to the top of the viewport while the rows scroll;
 *   below it each row is a card (`.stack-table`, index.css) and the visually hidden
 *   header is replaced by a visible "sort by" picker, so sorting works on a phone.
 * - A sortable header is a button inside a `th[aria-sort]`; numbers are right-aligned.
 * - `loading` keeps the header and draws grey bars, so the layout does not jump
 *   when the data arrives.
 */
export function DataTable<T, K extends string>({
  columns,
  rows,
  rowKey,
  sort,
  onSort,
  loading = false,
  skeletonRows = 6,
  caption,
  minWidthClass = 'lg:min-w-[42rem]',
  rowClass,
  rowProps,
  onRowClick,
  renderExpanded,
}: DataTableProps<T, K>) {
  const { t } = useI18n();
  const labelOf = (column: Column<T, K>): string =>
    column.label ?? (typeof column.header === 'string' ? column.header : String(column.key));
  const sortable = columns.filter((column) => column.sortable === true);

  return (
    <>
      {sortable.length > 0 && (
        <div className="flex items-center gap-2 border-b border-hairline px-3 py-2 text-xs lg:hidden">
          <label htmlFor="table-sort-key" className="text-text-secondary">
            {t('table.sortBy')}
          </label>
          <select
            id="table-sort-key"
            value={sort?.key ?? ''}
            onChange={(event) => {
              const column = sortable.find((candidate) => candidate.key === event.target.value);
              onSort(column === undefined ? null : { key: column.key, dir: column.firstDir ?? 'asc' });
            }}
            className="min-w-0 flex-1 rounded-field border border-hairline bg-panel-bg px-2 py-1 pointer-coarse:min-h-tap"
          >
            <option value="">{t('table.sortDefault')}</option>
            {sortable.map((column) => (
              <option key={column.key} value={column.key}>
                {labelOf(column)}
              </option>
            ))}
          </select>
          {sort !== null && (
            <button
              type="button"
              onClick={() => onSort({ key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
              aria-label={t('table.sortToggle')}
              className="rounded-field border border-hairline px-3 py-1 font-medium hover:bg-surface-hover pointer-coarse:min-h-tap"
            >
              {sort.dir === 'asc' ? t('table.sortAsc') : t('table.sortDesc')}
            </button>
          )}
        </div>
      )}

      <div className="overflow-x-auto lg:overflow-visible">
        <table
          role="table"
          aria-busy={loading || undefined}
          className={`stack-table w-full text-sm ${minWidthClass}`}
        >
          <caption className="sr-only">{caption}</caption>
          <thead role="rowgroup">
            <tr role="row" className="border-b border-hairline text-xs text-text-secondary">
              {columns.map((column) => {
                const align = column.align === 'right' ? 'text-right' : 'text-left';
                const active = sort !== null && sort.key === column.key;
                return (
                  <th
                    key={column.key}
                    role="columnheader"
                    scope="col"
                    aria-sort={column.sortable === true ? ariaSortOf(sort, column.key) : undefined}
                    className={`${HEAD} ${align} bg-panel-bg lg:sticky lg:top-0 lg:z-[1]`}
                  >
                    {column.sortable === true ? (
                      <button
                        type="button"
                        onClick={() => onSort(nextSort(sort, column.key, column.firstDir ?? 'asc'))}
                        className={`inline-flex items-center gap-1 font-medium hover:text-text-primary ${
                          column.align === 'right' ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span>{column.header}</span>
                        <span aria-hidden="true" className={active ? 'text-text-primary' : 'text-text-muted'}>
                          {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {loading
              ? Array.from({ length: skeletonRows }, (_, index) => (
                  <tr key={index} role="row" aria-hidden="true" className="border-b border-hairline">
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        role="cell"
                        data-label={column.actions === true ? undefined : labelOf(column)}
                        className={`px-3 py-3 ${column.align === 'right' ? 'text-right' : ''}`}
                      >
                        <Skeleton className={column.skeleton ?? 'w-24'} />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => {
                  const expanded = renderExpanded?.(row) ?? null;
                  return (
                    <Fragment key={rowKey(row)}>
                      <tr
                        role="row"
                        {...rowProps?.(row)}
                        onClick={onRowClick === undefined ? undefined : () => onRowClick(row)}
                        className={`border-b border-hairline align-top last:border-b-0 ${rowClass?.(row) ?? ''}`}
                      >
                        {columns.map((column) => (
                          <td
                            key={column.key}
                            role="cell"
                            data-label={column.actions === true ? undefined : labelOf(column)}
                            data-block={column.block === true ? '' : undefined}
                            className={`px-3 py-2 ${column.align === 'right' ? 'text-right tabular-nums' : ''} ${
                              column.actions === true ? 'stack-actions text-right' : ''
                            } ${column.cellClass ?? ''}`}
                          >
                            {column.cell(row)}
                          </td>
                        ))}
                      </tr>
                      {expanded !== null && (
                        <tr role="row" className="border-b border-hairline bg-surface-hover/50">
                          <td role="cell" data-block="" colSpan={columns.length} className="px-3 py-3">
                            {expanded}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
          </tbody>
        </table>
      </div>
      {loading && (
        <p role="status" className="sr-only">
          {t('table.loading')}
        </p>
      )}
    </>
  );
}
