import { describe, expect, it } from 'vitest';
import { cardStatus, churnIsEmpty, divergingSeries, scaleBars } from './membership';

const d = (day: string, joined: number, left: number) => ({ day, joined, left });

describe('scaleBars', () => {
  it('is linear against the largest value', () => {
    expect(scaleBars([100, 50], 100, 3)).toEqual([100, 50]);
  });

  it('lifts the smallest non-zero values to the floor but leaves zero at zero', () => {
    expect(scaleBars([201, 1, 0], 100, 3)).toEqual([100, 3, 0]);
  });

  it('is all zero when nothing is positive', () => {
    expect(scaleBars([0, 0], 100)).toEqual([0, 0]);
    expect(scaleBars([], 100)).toEqual([]);
  });
});

describe('divergingSeries', () => {
  it('shares one scale: equal joined and left are equal lengths', () => {
    const { columns, max } = divergingSeries([d('2026-11-01', 4, 4), d('2026-11-02', 2, 0)], 40);
    expect(max).toBe(4);
    expect(columns[0]).toMatchObject({ upPx: 40, downPx: 40 });
    expect(columns[1]).toMatchObject({ upPx: 20, downPx: 0 });
  });

  it('gives a tiny non-zero value a visible bar', () => {
    const { columns } = divergingSeries([d('2026-11-01', 200, 1)], 40);
    expect(columns[0]?.downPx).toBe(3);
  });

  it('marks days before tracking began as null, not zero, and keeps them out of the scale', () => {
    const { columns, max } = divergingSeries(
      [d('2026-11-01', 99, 99), d('2026-11-02', 2, 1)],
      40,
      '2026-11-02',
    );
    expect(columns[0]).toMatchObject({ joined: null, left: null, upPx: 0, downPx: 0 });
    expect(columns[1]).toMatchObject({ joined: 2, left: 1 });
    expect(max).toBe(2);
  });

  it('draws nothing when every day is zero', () => {
    const { columns, max } = divergingSeries([d('2026-11-01', 0, 0)], 40);
    expect(max).toBe(0);
    expect(columns[0]).toMatchObject({ upPx: 0, downPx: 0 });
  });
});

describe('cardStatus', () => {
  it('loads only while there is nothing yet', () => {
    expect(cardStatus({ isPending: true, isError: false }, false)).toBe('loading');
  });
  it('is empty only after the query returned no rows', () => {
    expect(cardStatus({ isPending: false, isError: false }, false)).toBe('empty');
  });
  it('is ready with rows, and error wins over everything', () => {
    expect(cardStatus({ isPending: false, isError: false }, true)).toBe('ready');
    expect(cardStatus({ isPending: false, isError: true }, true)).toBe('error');
  });
});

describe('churnIsEmpty', () => {
  it('is true for no rows or all-zero rows', () => {
    expect(churnIsEmpty([])).toBe(true);
    expect(churnIsEmpty([d('2026-11-01', 0, 0)])).toBe(true);
  });
  it('is false once either direction has a value', () => {
    expect(churnIsEmpty([d('2026-11-01', 0, 1)])).toBe(false);
  });
  it('ignores days before tracking began', () => {
    expect(churnIsEmpty([d('2026-10-01', 5, 5), d('2026-11-02', 0, 0)], '2026-11-01')).toBe(true);
  });
});
