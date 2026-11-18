import type { AppError, Clock, Result } from '@ott/kernel';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

export type { Clock };

/**
 * The media bucket, from this service's side (D-147). Bytes never pass through
 * here (AGENTS rule 10): there is nothing to upload or sign, only objects to remove.
 */
export interface MediaObjects {
  /**
   * Removes every object whose key starts with `prefix`; returns how many.
   * **Idempotent**: a prefix with nothing under it succeeds with 0.
   */
  deleteByPrefix(prefix: string): Promise<Result<number, AppError>>;
}

/** Tells identity this service's part of a deletion is done (or has given up). */
export interface DeletionStepReporter {
  report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>>;
}
