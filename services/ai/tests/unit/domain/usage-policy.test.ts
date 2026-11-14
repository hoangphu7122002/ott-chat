import { describe, expect, it } from 'vitest';
import { canTransitionLedgerStatus, isBudgetExceeded } from '@ai/domain/usage-policy.js';

describe('Usage Policy & Status Transitions', () => {
  it('allows valid transitions from reserved', () => {
    expect(canTransitionLedgerStatus('reserved', 'settled')).toBe(true);
    expect(canTransitionLedgerStatus('reserved', 'cancelled')).toBe(true);
    expect(canTransitionLedgerStatus('reserved', 'reaped')).toBe(true);
  });

  it('rejects transitions from terminal states', () => {
    expect(canTransitionLedgerStatus('settled', 'cancelled')).toBe(false);
    expect(canTransitionLedgerStatus('cancelled', 'settled')).toBe(false);
    expect(canTransitionLedgerStatus('reaped', 'settled')).toBe(false);
  });

  it('detects budget exceeded correctly', () => {
    expect(isBudgetExceeded(40_000, 10_000, 50_000)).toBe(false);
    expect(isBudgetExceeded(40_000, 10_001, 50_000)).toBe(true);
    expect(isBudgetExceeded(50_000, 1, 50_000)).toBe(true);
  });
});
