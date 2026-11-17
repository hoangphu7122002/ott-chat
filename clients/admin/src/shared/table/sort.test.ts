import { describe, expect, it } from 'vitest';
import { ariaSortOf, compareNumbers, compareText, formatSort, nextSort, parseSort, sortRows } from './sort';

const KEYS = ['name', 'messages'] as const;

describe('parseSort / formatSort', () => {
  it('round-trips a valid state', () => {
    expect(parseSort('messages:desc', KEYS)).toEqual({ key: 'messages', dir: 'desc' });
    expect(formatSort({ key: 'messages', dir: 'desc' })).toBe('messages:desc');
    expect(formatSort(null)).toBeNull();
  });

  it('ignores anything a stale or hand-edited URL could hold', () => {
    expect(parseSort(null, KEYS)).toBeNull();
    expect(parseSort('', KEYS)).toBeNull();
    expect(parseSort('email:asc', KEYS)).toBeNull();
    expect(parseSort('name:sideways', KEYS)).toBeNull();
    expect(parseSort('name', KEYS)).toBeNull();
  });
});

describe('nextSort', () => {
  it('cycles first direction, then the opposite, then back to the server order', () => {
    const first = nextSort(null, 'name', 'asc');
    expect(first).toEqual({ key: 'name', dir: 'asc' });
    const second = nextSort(first, 'name', 'asc');
    expect(second).toEqual({ key: 'name', dir: 'desc' });
    expect(nextSort(second, 'name', 'asc')).toBeNull();
  });

  it('honours a descending first direction (numbers)', () => {
    const first = nextSort(null, 'messages', 'desc');
    expect(first).toEqual({ key: 'messages', dir: 'desc' });
    expect(nextSort(first, 'messages', 'desc')).toEqual({ key: 'messages', dir: 'asc' });
  });

  it('starts another column afresh', () => {
    expect(nextSort({ key: 'name', dir: 'desc' }, 'messages', 'desc')).toEqual({
      key: 'messages',
      dir: 'desc',
    });
  });
});

describe('ariaSortOf', () => {
  it('is none for every column but the sorted one', () => {
    const sort = { key: 'name', dir: 'asc' } as const;
    expect(ariaSortOf(sort, 'name')).toBe('ascending');
    expect(ariaSortOf({ key: 'name', dir: 'desc' }, 'name')).toBe('descending');
    expect(ariaSortOf(sort, 'messages')).toBe('none');
    expect(ariaSortOf(null, 'name')).toBe('none');
  });
});

describe('sortRows', () => {
  const rows = [
    { id: 1, name: 'Đức', n: 5 },
    { id: 2, name: 'An', n: 9 },
    { id: 3, name: 'Zoe', n: 5 },
    { id: 4, name: 'Bình', n: 1 },
  ];
  const compare = {
    name: (a: (typeof rows)[number], b: (typeof rows)[number]) => compareText(a.name, b.name),
    messages: (a: (typeof rows)[number], b: (typeof rows)[number]) => compareNumbers(a.n, b.n),
  };

  it('keeps the incoming order when there is no sort, and does not mutate', () => {
    expect(sortRows(rows, null, compare)).toBe(rows);
    sortRows(rows, { key: 'name', dir: 'asc' }, compare);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4]);
  });

  it('sorts text by locale, so Đ comes after D-less names but before Z', () => {
    expect(sortRows(rows, { key: 'name', dir: 'asc' }, compare).map((r) => r.name)).toEqual([
      'An',
      'Bình',
      'Đức',
      'Zoe',
    ]);
  });

  it('is stable: ties keep their order in either direction', () => {
    expect(sortRows(rows, { key: 'messages', dir: 'asc' }, compare).map((r) => r.id)).toEqual([4, 1, 3, 2]);
    expect(sortRows(rows, { key: 'messages', dir: 'desc' }, compare).map((r) => r.id)).toEqual([2, 1, 3, 4]);
  });
});
