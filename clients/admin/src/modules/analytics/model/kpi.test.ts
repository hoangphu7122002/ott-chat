import { describe, expect, it } from 'vitest';
import { averageOf, deltaOf, perDay, ratio, roundTo } from './kpi';

describe('deltaOf', () => {
  it('reports a rise with its absolute and percentage change', () => {
    expect(deltaOf(120, 100)).toEqual({ diff: 20, percent: 20, direction: 'up' });
  });

  it('reports a fall', () => {
    expect(deltaOf(75, 100)).toEqual({ diff: -25, percent: -25, direction: 'down' });
  });

  it('is flat when nothing changed', () => {
    expect(deltaOf(10, 10)).toEqual({ diff: 0, percent: 0, direction: 'flat' });
  });

  it('has no percentage when the previous period was zero, but still a difference', () => {
    expect(deltaOf(16, 0)).toEqual({ diff: 16, percent: undefined, direction: 'up' });
    expect(deltaOf(0, 0)).toEqual({ diff: 0, percent: undefined, direction: 'flat' });
  });

  it('rounds a fractional difference to the digits shown, so float noise is not a trend', () => {
    expect(deltaOf(0.3, 0.1 + 0.2, 1).direction).toBe('flat');
    expect(deltaOf(12.34, 12.3, 1)).toMatchObject({ diff: 0, direction: 'flat' });
    expect(deltaOf(12.9, 12.3, 1)).toMatchObject({ diff: 0.6, direction: 'up' });
  });
});

describe('perDay / averageOf / ratio', () => {
  it('divides a total over the window', () => {
    expect(perDay(300, 30)).toBe(10);
    expect(perDay(5, 0)).toBe(0);
  });

  it('averages a series, and is 0 for none', () => {
    expect(averageOf([])).toBe(0);
    expect(
      averageOf([
        { day: '2026-11-01', count: 2 },
        { day: '2026-11-02', count: 4 },
      ]),
    ).toBe(3);
  });

  it('never divides by zero', () => {
    expect(ratio(10, 4)).toBe(2.5);
    expect(ratio(10, 0)).toBe(0);
  });
});

describe('roundTo', () => {
  it('rounds to the given digits', () => {
    expect(roundTo(1.25, 1)).toBe(1.3);
    expect(roundTo(1.234, 2)).toBe(1.23);
    expect(roundTo(7.5, 0)).toBe(8);
  });
});
