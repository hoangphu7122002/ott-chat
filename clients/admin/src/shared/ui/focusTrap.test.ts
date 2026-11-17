import { describe, expect, it } from 'vitest';
import { nextFocusIndex } from './focusTrap';

describe('nextFocusIndex', () => {
  it('moves forward and backward by one', () => {
    expect(nextFocusIndex(3, 0, false)).toBe(1);
    expect(nextFocusIndex(3, 2, true)).toBe(1);
  });

  it('wraps at both ends, so focus never leaves the dialog', () => {
    expect(nextFocusIndex(3, 2, false)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
  });

  it('pulls focus in from outside the trap', () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
  });

  it('a one-control dialog keeps focus on it', () => {
    expect(nextFocusIndex(1, 0, false)).toBe(0);
    expect(nextFocusIndex(1, 0, true)).toBe(0);
  });

  it('has nowhere to go with no controls', () => {
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});
