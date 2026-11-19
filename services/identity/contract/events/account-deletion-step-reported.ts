import type { AccountDeletionStep } from '@identity/contract/api/account-deletion.js';

/**
 * One service finished (or gave up on) its part of an account deletion
 * (FR-1.12, D-147). Published by chat, analytics, notification and media;
 * consumed by identity, which records it and removes the sign-in once all
 * four are `done`.
 *
 * `failed` is sent only on a consumer's last delivery attempt, so an admin can
 * see which step is stuck before the message reaches a dead-letter queue. A
 * later `done` (after a retry) replaces it. Reporting twice is harmless.
 */
export interface AccountDeletionStepReportedEvent {
  readonly type: 'AccountDeletionStepReported';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly userId: string;
  readonly step: AccountDeletionStep;
  readonly outcome: 'done' | 'failed';
  /** Why it failed; `null` when it did not. */
  readonly reason: string | null;
}

/**
 * Deliveries a consumer's queue allows before the message goes to the DLQ
 * (`max_receive_count` in terraform/modules/event-bus). A consumer reports
 * `failed` on this delivery — keep the two in step
 * (tests/unit/contract/last-delivery-attempt.test.ts checks it).
 */
export const LAST_DELIVERY_ATTEMPT = 5;
