/**
 * An account was deleted (FR-1.12, D-147). The start of the deletion saga:
 * every service that holds data about `userId` erases or anonymises its own
 * and answers with `AccountDeletionStepReportedEvent`.
 *
 * Written to `identity.outbox` in the same transaction as the request, so an
 * account is never marked deleted without the event that makes the rest follow.
 * A command more than a snapshot — but a consumer may be handed it twice, so
 * every step is idempotent.
 */
export interface AccountDeletedEvent {
  readonly type: 'AccountDeleted';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly userId: string;
}
