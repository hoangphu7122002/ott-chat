import { describe, expect, it } from 'vitest';
import { utcDayRange } from './days';
import { rangeOf } from './windows';

describe('rangeOf', () => {
  it('spans exactly `days` UTC days, inclusive of both ends', () => {
    const end = new Date('2026-10-03T23:59:00Z');
    expect(rangeOf(7, end)).toEqual({ from: '2026-09-27', to: '2026-10-03' });
  });

  it('agrees with utcDayRange, the list the charts are filled against', () => {
    const end = new Date('2026-03-01T00:30:00Z');
    const days = utcDayRange(30, end);
    expect(rangeOf(30, end)).toEqual({ from: days[0], to: days[29] });
  });

  it('a one-day window is a single day', () => {
    expect(rangeOf(1, new Date('2026-01-01T12:00:00Z'))).toEqual({ from: '2026-01-01', to: '2026-01-01' });
  });
});
