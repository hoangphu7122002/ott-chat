export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  readonly key: K;
  readonly dir: SortDir;
}

/** `"messages:desc"` → state; anything else (unknown column, bad direction) → `null`, so a stale or hand-edited URL never throws. */
export function parseSort<K extends string>(raw: string | null, allowed: readonly K[]): SortState<K> | null {
  if (raw === null) return null;
  const [key, dir] = raw.split(':');
  const column = allowed.find((candidate) => candidate === key);
  if (column === undefined || (dir !== 'asc' && dir !== 'desc')) return null;
  return { key: column, dir };
}

export function formatSort(sort: SortState | null): string | null {
  return sort === null ? null : `${sort.key}:${sort.dir}`;
}

/**
 * What clicking a header does: first click sorts in `firstDir` (numbers start
 * high-to-low, text low-to-high), second flips it, third returns to the
 * server's own order. Clicking another column starts that column afresh.
 */
export function nextSort<K extends string>(
  current: SortState<K> | null,
  key: K,
  firstDir: SortDir = 'asc',
): SortState<K> | null {
  if (current === null || current.key !== key) return { key, dir: firstDir };
  if (current.dir === firstDir) return { key, dir: firstDir === 'asc' ? 'desc' : 'asc' };
  return null;
}

export type AriaSort = 'ascending' | 'descending' | 'none';

export function ariaSortOf(current: SortState | null, key: string): AriaSort {
  if (current === null || current.key !== key) return 'none';
  return current.dir === 'asc' ? 'ascending' : 'descending';
}

/** Stable; `null` keeps the incoming order. Rows that tie keep the order they had. */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K> | null,
  compare: Readonly<Record<K, (a: T, b: T) => number>>,
): readonly T[] {
  if (sort === null) return rows;
  const sign = sort.dir === 'asc' ? 1 : -1;
  const by = compare[sort.key];
  return [...rows].sort((a, b) => sign * by(a, b));
}

export const compareNumbers = (a: number, b: number): number => a - b;

/** Locale-aware, so "Đức" sorts among the Đ's rather than after Z. */
export const compareText = (a: string, b: string): number =>
  a.localeCompare(b, 'vi', { sensitivity: 'base' });
