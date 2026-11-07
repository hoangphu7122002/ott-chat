/**
 * Default caps and budget thresholds in micro-USD.
 * 1 USD = 1,000,000 micro-USD.
 */
export const DEFAULT_BUDGET_LIMITS = {
  /** Maximum micro-USD allowed per user per day ($0.05) */
  userDailyCapMicroUsd: 50_000,
  /** Maximum micro-USD allowed globally per day ($2.00) */
  globalDailyBudgetMicroUsd: 2_000_000,
  /** Maximum micro-USD allowed globally per month ($20.00) */
  globalMonthlyBudgetMicroUsd: 20_000_000,
  /** Reservation TTL in seconds before an uncommitted reservation can be reaped */
  reservationTtlSeconds: 60,
} as const;

export type LedgerStatus = 'reserved' | 'settled' | 'cancelled' | 'reaped';

export function canTransitionLedgerStatus(from: LedgerStatus, to: LedgerStatus): boolean {
  switch (from) {
    case 'reserved':
      return to === 'settled' || to === 'cancelled' || to === 'reaped';
    case 'settled':
    case 'cancelled':
    case 'reaped':
      return false; // Terminal states
  }
}

export function isBudgetExceeded(
  currentUsageMicroUsd: number,
  additionalCostMicroUsd: number,
  limitMicroUsd: number,
): boolean {
  return currentUsageMicroUsd + additionalCostMicroUsd > limitMicroUsd;
}
