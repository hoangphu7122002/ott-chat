import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
import {
  LAST_DELIVERY_ATTEMPT,
  type AccountDeletionStepReportedEvent,
} from '@identity/contract/events/account-deletion-step-reported.js';
import type { AccountErasure, Clock, DeletionStepReporter } from './ports.js';

export interface HandleAccountDeletedPorts {
  readonly erasure: AccountErasure;
  readonly reporter: DeletionStepReporter;
  readonly clock: Clock;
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
    step: 'notification',
    outcome,
    reason,
  };
  return ports.reporter.report(event);
};

/**
 * FR-1.12, D-147 — notification's step of an account deletion: erase, then tell
 * identity. Reporting is part of the unit of work, so a failed report fails the
 * record and the (idempotent) erasure and report run again. On the last delivery
 * attempt a failure is reported as `failed` first (`attempt` is SQS's
 * `ApproximateReceiveCount`).
 *
 * No `processed_events` claim: the erasure matches nothing the second time, and
 * a claim taken before the work would strand a half-done step on a crash.
 */
export const handleAccountDeleted = async (
  ports: HandleAccountDeletedPorts,
  event: AccountDeletedEvent,
  attempt: number,
): Promise<Result<void, AppError>> => {
  const erased = await ports.erasure.eraseFor(event.userId, ports.clock.now());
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
