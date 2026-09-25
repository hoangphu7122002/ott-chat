import { describe, expect, it } from 'vitest';
import { dayOf } from '@analytics/domain/day.js';

describe('dayOf', () => {
  it('extracts the UTC calendar day an event occurred on', () => {
    expect(dayOf('2026-09-25T10:00:00.000Z')).toBe('2026-09-25');
  });

  it('rolls up to the day the timestamp names, not to today', () => {
    // occurredAt is when the thing happened, never when a consumer sees it.
    expect(dayOf('2020-01-01T23:59:59.999Z')).toBe('2020-01-01');
  });
});
