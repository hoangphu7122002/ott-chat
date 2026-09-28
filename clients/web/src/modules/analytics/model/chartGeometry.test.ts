import { describe, expect, it } from 'vitest';
import { areaPath, axisMax, linePath, linePoints, proportionalScale } from './chartGeometry';

describe('axisMax', () => {
  it('is the largest value, and never below zero', () => {
    expect(axisMax([0, 10, 5])).toBe(10);
    expect(axisMax([0, 0, 0])).toBe(0);
    expect(axisMax([])).toBe(0);
  });
});

describe('linePath', () => {
  it('builds an SVG path scaling values into [0, height] and x evenly across width', () => {
    // domain [0, 10] → value 0 sits at the bottom (y = height), value 10 at the top (y = 0)
    expect(linePath([0, 10, 5], 100, 50)).toBe('M 0 50 L 50 0 L 100 25');
  });

  it('draws an all-zero window on the baseline, which is where zero is', () => {
    // T28 reversed the mid-height rule this file used to assert. The chart now
    // prints its own axis (`axisMax` at the top gridline, `0` at the baseline),
    // and a flat line halfway up a box labelled 0…16 reads as steady mid-level
    // activity — which is exactly what T27 measured real data drawing for a
    // thirty-day window in which nothing happened. See `linePoints`.
    expect(linePath([0, 0, 0], 100, 50)).toBe('M 0 50 L 50 50 L 100 50');
  });

  it('anchors the domain at zero, so a constant non-zero series is not drawn on the floor', () => {
    // The old `min → bottom` rule drew every one of these at y = height, i.e.
    // at the axis's zero, for a series that never goes near zero.
    expect(linePath([5, 5, 5], 100, 50)).toBe('M 0 0 L 50 0 L 100 0');
    expect(linePath([10, 12, 11], 100, 12)).toBe('M 0 2 L 50 0 L 100 1');
  });

  it('returns an empty string for fewer than two points — nothing to connect', () => {
    expect(linePath([], 100, 50)).toBe('');
    expect(linePath([5], 100, 50)).toBe('');
  });
});

describe('linePoints', () => {
  it('gives the marker coordinates the path is drawn from, so a dot cannot drift off the line', () => {
    expect(linePoints([0, 10, 5], 100, 50)).toEqual([
      { x: 0, y: 50 },
      { x: 50, y: 0 },
      { x: 100, y: 25 },
    ]);
  });

  it('returns nothing for an empty series', () => {
    expect(linePoints([], 100, 50)).toEqual([]);
  });
});

describe('areaPath', () => {
  it('closes the line down to the baseline and back', () => {
    expect(areaPath([0, 10, 5], 100, 50)).toBe('M 0 50 L 50 0 L 100 25 L 100 50 L 0 50 Z');
  });

  it('is empty whenever the line is', () => {
    expect(areaPath([5], 100, 50)).toBe('');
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
