import { describe, expect, it } from 'vitest';
import { linePath, proportionalScale } from './chartGeometry';

describe('linePath', () => {
  it('builds an SVG path scaling values into [0, height] and x evenly across width', () => {
    // min 0, max 10 → value 0 sits at the bottom (y = height), value 10 at the top (y = 0)
    expect(linePath([0, 10, 5], 100, 50)).toBe('M 0 50 L 50 0 L 100 25');
  });

  it('draws a flat mid-height line when every value is equal, rather than dividing by zero', () => {
    expect(linePath([0, 0, 0], 100, 50)).toBe('M 0 25 L 50 25 L 100 25');
  });

  it('returns an empty string for fewer than two points — nothing to connect', () => {
    expect(linePath([], 100, 50)).toBe('');
    expect(linePath([5], 100, 50)).toBe('');
  });
});

describe('proportionalScale', () => {
  it('scales each value proportionally to the largest, into [0, size]', () => {
    expect(proportionalScale([0, 10, 5], 50)).toEqual([0, 50, 25]);
  });

  it('returns all zeros rather than dividing by zero when every value is zero', () => {
    expect(proportionalScale([0, 0], 50)).toEqual([0, 0]);
  });

  it('returns an empty array for no values', () => {
    expect(proportionalScale([], 50)).toEqual([]);
  });
});
