import { describe, expect, it } from 'vitest';
import { COALESCE_WINDOW_MS, withinCoalesceWindow } from '@notification/domain/coalesce-window.js';

describe('withinCoalesceWindow', () => {
  it('is true when the gap is smaller than the window', () => {
    const lastUpdatedAt = new Date('2026-09-25T10:00:00.000Z');
    const now = new Date('2026-09-25T10:00:30.000Z'); // 30s later
    expect(withinCoalesceWindow(lastUpdatedAt, now, 60_000)).toBe(true);
  });

  it('is false once the gap exceeds the window', () => {
    const lastUpdatedAt = new Date('2026-09-25T10:00:00.000Z');
    const now = new Date('2026-09-25T10:01:01.000Z'); // 61s later
    expect(withinCoalesceWindow(lastUpdatedAt, now, 60_000)).toBe(false);
  });

  it('is true exactly at the boundary', () => {
    const lastUpdatedAt = new Date('2026-09-25T10:00:00.000Z');
    const now = new Date('2026-09-25T10:01:00.000Z'); // exactly 60s later
    expect(withinCoalesceWindow(lastUpdatedAt, now, 60_000)).toBe(true);
  });

  it('defaults to COALESCE_WINDOW_MS when no window is given', () => {
    const lastUpdatedAt = new Date('2026-09-25T10:00:00.000Z');
    const justInside = new Date(lastUpdatedAt.getTime() + COALESCE_WINDOW_MS);
    const justOutside = new Date(lastUpdatedAt.getTime() + COALESCE_WINDOW_MS + 1);
    expect(withinCoalesceWindow(lastUpdatedAt, justInside)).toBe(true);
    expect(withinCoalesceWindow(lastUpdatedAt, justOutside)).toBe(false);
  });
});
