import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChartDataTable } from '@admin/modules/analytics/components/ChartDataTable';
import { ShortcutHelp } from '@admin/modules/moderation/components/ShortcutHelp';
import { SHORTCUTS } from '@admin/modules/moderation/model/shortcuts';
import { I18nProvider } from '@admin/shared/i18n';
import { DataTable } from '@admin/shared/table/DataTable';
import type { Column } from '@admin/shared/table/DataTable';
import { Dialog } from './Dialog';
import { EmptyState } from './EmptyState';
import { FilterChips } from './FilterChips';
import { UndoToast } from './UndoToast';

/**
 * Markup-level checks: what a screen reader and a stylesheet can rely on. There
 * is no DOM here (no jsdom in the repo), so behaviour that needs one, such as
 * focus return and Escape, is covered by the Playwright spec instead.
 */
const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(I18nProvider, { initialLocale: 'en', children: element }));

const noop = () => undefined;

describe('EmptyState', () => {
  it('"no data yet" is a status with no button', () => {
    const html = render(createElement(EmptyState, { kind: 'empty', message: 'Nothing yet' }));
    expect(html).toContain('role="status"');
    expect(html).toContain('data-empty-kind="empty"');
    expect(html).not.toContain('<button');
  });

  it('"filters hide everything" offers to clear them', () => {
    const html = render(
      createElement(EmptyState, {
        kind: 'filtered',
        message: 'No match',
        action: { label: 'Clear filters', onClick: noop },
      }),
    );
    expect(html).toContain('data-empty-kind="filtered"');
    expect(html).toContain('Clear filters');
  });

  it('an error is an alert with a retry', () => {
    const html = render(
      createElement(EmptyState, {
        kind: 'error',
        message: 'Could not load',
        action: { label: 'Try again', onClick: noop },
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Try again');
  });
});

describe('FilterChips', () => {
  it('draws nothing when no filter is on', () => {
    expect(render(createElement(FilterChips, { chips: [], onRemove: noop, onClear: noop }))).toBe('');
  });

  it('each chip is a button that says what removing it does, plus a clear-all', () => {
    const html = render(
      createElement(FilterChips, {
        chips: [{ id: 'status', label: 'Status: Locked' }],
        onRemove: noop,
        onClear: noop,
      }),
    );
    expect(html).toContain('aria-label="Remove filter: Status: Locked"');
    expect(html).toContain('Clear filters');
    expect(html).toContain('aria-label="Active filters"');
  });
});

interface Row {
  readonly id: string;
  readonly name: string;
  readonly n: number;
}

const columns: readonly Column<Row, 'name' | 'n'>[] = [
  { key: 'name', header: 'Name', sortable: true, cell: (row) => row.name },
  { key: 'n', header: 'Messages', align: 'right', sortable: true, firstDir: 'desc', cell: (row) => row.n },
];

const table = (props: Partial<Parameters<typeof DataTable<Row, 'name' | 'n'>>[0]> = {}) =>
  render(
    createElement(DataTable<Row, 'name' | 'n'>, {
      columns,
      rows: [{ id: '1', name: 'An', n: 5 }],
      rowKey: (row) => row.id,
      sort: null,
      onSort: noop,
      caption: 'People',
      ...props,
    }),
  );

describe('DataTable', () => {
  it('marks only the sorted column with aria-sort, the rest "none"', () => {
    const html = table({ sort: { key: 'n', dir: 'desc' } });
    expect(html).toMatch(/aria-sort="none"[^>]*>(?:(?!<th).)*Name/s);
    expect(html).toMatch(/aria-sort="descending"[^>]*>(?:(?!<th).)*Messages/s);
  });

  it('right-aligns the number column, header and cells', () => {
    const html = table();
    expect(html).toMatch(/<th[^>]*text-right[^>]*>(?:(?!<th).)*Messages/s);
    expect(html).toMatch(/<td[^>]*text-right[^>]*>5<\/td>/);
  });

  it('sticks the header from the desktop breakpoint', () => {
    expect(table()).toContain('lg:sticky');
  });

  it('names the table for screen readers', () => {
    expect(table()).toContain('<caption class="sr-only">People</caption>');
  });

  it('offers a sort picker for the card layout, where the header is hidden', () => {
    const html = table();
    expect(html).toContain('lg:hidden');
    expect(html).toContain('Sort by');
  });

  it('while loading: keeps the header, draws hidden skeleton rows, says "Loading…"', () => {
    const html = table({ loading: true, rows: [], skeletonRows: 3 });
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/<tr role="row" aria-hidden="true"/g)).toHaveLength(3);
    expect(html).toContain('animate-pulse');
    expect(html).toContain('Loading…');
    expect(html).toContain('Messages');
  });

  it('an expanded row draws its details under the row', () => {
    const html = table({ renderExpanded: (row) => `details of ${row.name}` });
    expect(html).toContain('details of An');
  });
});

describe('Dialog', () => {
  it('is a modal dialog labelled by its visible heading', () => {
    const html = render(createElement(Dialog, { title: 'Lock An?', onClose: noop, children: 'body' }));
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(labelledBy).toBeDefined();
    expect(html).toContain(`<h2 id="${labelledBy}"`);
    expect(html).toContain('Lock An?');
  });
});

describe('UndoToast', () => {
  it('is a polite live region with an Undo button', () => {
    const html = render(createElement(UndoToast, { message: 'Approved 2', onUndo: noop, onDismiss: noop }));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Approved 2');
    expect(html).toContain('Undo');
  });
});

describe('ShortcutHelp', () => {
  it('is a collapsed "?" button until opened', () => {
    const html = render(createElement(ShortcutHelp, { open: false, onOpenChange: noop }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('<kbd');
  });

  it('opened, lists every shortcut key the handler responds to', () => {
    const html = render(createElement(ShortcutHelp, { open: true, onOpenChange: noop }));
    expect(html).toContain('aria-expanded="true"');
    for (const { keys } of SHORTCUTS) for (const key of keys) expect(html).toContain(`>${key}</kbd>`);
    expect(html).toContain('Shortcuts are off while you type');
  });
});

describe('ChartDataTable (the chart text fallback)', () => {
  const points = [
    { day: '2026-11-16', count: 3 },
    { day: '2026-11-17', count: 8 },
  ];

  it('is a disclosure holding a captioned table of every day', () => {
    const html = render(createElement(ChartDataTable, { title: 'Messages per day', points }));
    expect(html).toContain('<details');
    expect(html).toContain('Show as table');
    expect(html).toContain('Messages per day, values per day');
    expect(html).toContain('>8</td>');
    expect(html).not.toContain('Previous period');
  });

  it('adds the previous period when it lines up day for day', () => {
    const previous = [
      { day: '2026-11-14', count: 1 },
      { day: '2026-11-15', count: 2 },
    ];
    const html = render(createElement(ChartDataTable, { title: 'x', points, previous }));
    expect(html).toContain('Previous period');
    expect(html).toContain('>2</td>');
  });
});
