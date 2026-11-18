import { ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import type { AccountDeletedEvent } from '@identity/contract/events/account-deleted.js';
import {
  LAST_DELIVERY_ATTEMPT,
  type AccountDeletionStepReportedEvent,
} from '@identity/contract/events/account-deletion-step-reported.js';
import { userMediaPrefixes } from '@media/domain/user-media-prefixes.js';
import type { Clock, DeletionStepReporter, MediaObjects } from './ports.js';

export interface HandleAccountDeletedPorts {
  readonly objects: MediaObjects;
  readonly reporter: DeletionStepReporter;
  readonly clock: Clock;
}

/** FR-1.12, D-147 — removes every object a user uploaded: their files and their profile picture. */
export const purgeUserMedia = async (
  ports: Pick<HandleAccountDeletedPorts, 'objects'>,
  userId: string,
): Promise<Result<number, AppError>> => {
  const prefixes = userMediaPrefixes(userId);
  if (!prefixes.ok) return prefixes;
  let removed = 0;
  for (const prefix of prefixes.value) {
    const result = await ports.objects.deleteByPrefix(prefix);
    if (!result.ok) return result;
    removed += result.value;
  }
  return ok(removed);
};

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
    step: 'media',
    outcome,
    reason,
  };
  return ports.reporter.report(event);
};

/**
 * FR-1.12, D-147 — media's step of an account deletion: purge, then tell
 * identity. Reporting is part of the unit of work, so a failed report fails the
 * record and the (idempotent) purge and report run again. On the last delivery
 * attempt a failure is reported as `failed` first (`attempt` is SQS's
 * `ApproximateReceiveCount`).
 */
export const handleAccountDeleted = async (
  ports: HandleAccountDeletedPorts,
  event: AccountDeletedEvent,
  attempt: number,
): Promise<Result<void, AppError>> => {
  const purged = await purgeUserMedia(ports, event.userId);
  if (purged.ok) return report(ports, event.userId, 'done', null);
  if (attempt >= LAST_DELIVERY_ATTEMPT) {
    await report(
      ports,
      event.userId,
      'failed',
      `${purged.error.code}: ${purged.error.message.slice(0, 160)}`,
    );
  }
  return purged;
};
