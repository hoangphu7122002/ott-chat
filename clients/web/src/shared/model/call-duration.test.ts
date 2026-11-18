import { describe, expect, it } from 'vitest';
import { formatCallDuration } from './call-duration';

describe('formatCallDuration', () => {
  it('reads like a clock', () => {
    expect(formatCallDuration(0)).toBe('0:00');
    expect(formatCallDuration(7)).toBe('0:07');
    expect(formatCallDuration(192)).toBe('3:12');
    expect(formatCallDuration(3600)).toBe('1:00:00');
    expect(formatCallDuration(3723)).toBe('1:02:03');
  });

  it('is never negative or fractional or NaN', () => {
    expect(formatCallDuration(-5)).toBe('0:00');
    expect(formatCallDuration(59.9)).toBe('0:59');
    expect(formatCallDuration(Number.NaN)).toBe('0:00');
  });
});
