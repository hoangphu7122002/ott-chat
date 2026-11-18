import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { eraseAccount, type EraseAccountPorts } from './erase-account.js';
import type { DeletionStepReporter } from './ports.js';

export interface HandleAccountDeletedPorts extends EraseAccountPorts {
  readonly reporter: DeletionStepReporter;
}

const report = (
  ports: HandleAccountDeletedPorts,
  userId: string,
  outcome: 'done' | 'failed',
  reason: string | null,
): Promise<Result<void, AppError>> => {
  const event: AccountDeletionStepReportedEvent = {
    type: 'AccountDeletionStepReported',
    eventId: uuidv7(),
    occurredAt: ports.clock.now().toISOString(),
    userId,
    step: 'chat',
    outcome,
    reason,
  };
  return ports.reporter.report(event);
};

/**
 * FR-1.12, D-147 — chat's step of an account deletion: erase, then tell identity.
 *
 * Reporting is part of the unit of work: if it fails the whole record fails and
 * is redelivered, and the erasure (idempotent) runs again and reports again.
 * On the **last** delivery attempt a failure is reported as `failed` first, so
 * an admin sees which service is stuck before the message is dead-lettered.
 * `attempt` is SQS's `ApproximateReceiveCount`.
 */
export const handleAccountDeleted = async (
  ports: HandleAccountDeletedPorts,
  event: AccountDeletedEvent,
  attempt: number,
): Promise<Result<void, AppError>> => {
  const erased = await eraseAccount(ports, { userId: event.userId });
  if (erased.ok) return report(ports, event.userId, 'done', null);
  if (attempt >= LAST_DELIVERY_ATTEMPT) {
    await report(
      ports,
      event.userId,
      'failed',
      `${erased.error.code}: ${erased.error.message.slice(0, 160)}`,
    );
  }
  return erased;
};
