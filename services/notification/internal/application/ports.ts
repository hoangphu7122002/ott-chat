import type { AppError, Clock, Result } from '@ott/kernel';
import type { NotificationType } from '@notification/domain/notification-type.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

export type { Clock };

/**
 * D-147 — what notification does when an account is deleted (FR-1.12): the
 * notifications **addressed to them** are soft-deleted (NFR-10), so nothing is
 * left to list or count. Notifications other people hold *about* them
 * (`actor_id`) stay — they are in someone else's inbox and read "Deleted user".
 * **Idempotent**: a second run matches nothing.
 */
export interface AccountErasure {
  eraseFor(recipientId: string, now: Date): Promise<Result<void, AppError>>;
}

/** Tells identity this service's part of a deletion is done (or has given up). */
export interface DeletionStepReporter {
  report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>>;
}

/**
 * `(eventId, handler)` is the idempotency key (D-56) — this string is the
 * `handler` half, shared by every use case in this service, and it must
 * never change once deployed: changing it would make every already-processed
 * event look unprocessed again.
 */
export const HANDLER_NAME = 'notification';

/**
 * `public.processed_events`, from this consumer's side (D-56). Keyed by
 * `(eventId, handler)`, never `eventId` alone — three consumers see the same
 * event, and a narrower key would let whichever ran first suppress the
 * other two.
 *
 * `claim` is the insert-before-act half of the pattern: call it before doing
 * anything else, and only act on `'claimed'`. `'duplicate'` means some
 * earlier delivery of this exact (event, handler) pair already ran — skip,
 * do not repeat the side effect.
 */
export interface EventStore {
  claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>>;
}

export interface MessageNotification {
  readonly id: string;
  /** `message` for an ordinary one; `mention` (FR-5.13) when the message names this recipient. */
  readonly type: NotificationType['value'];
  readonly recipientId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly senderId: string;
  readonly preview: string;
  readonly createdAt: Date;
}

export interface ReactionNotificationUpsert {
  /** Used only if this call ends up creating a new row, never on a merge. */
  readonly id: string;
  readonly recipientId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly reactorId: string;
  readonly reaction: string;
  readonly now: Date;
}

/** `notification.notifications` — the table this service owns. */
export interface NotificationRepository {
  createMessageNotifications(notifications: readonly MessageNotification[]): Promise<Result<void, AppError>>;

  /**
   * FR-8.2 — merges into the latest still-open reaction notification for
   * this (recipient, message) pair if it is within `windowMs`, otherwise
   * opens a new one. **One call, not a separate read-then-write**: SQS may
   * deliver two `ReactionAdded` events for the same message to two
   * concurrent Lambda invocations, and a read-decide-write split across
   * two round trips from application code cannot be made atomic — this
   * has to be the adapter's job, inside one transaction, serialised by an
   * advisory lock scoped to (recipientId, messageId). The coalesce-or-not
   * decision itself stays the pure, unit-tested `withinCoalesceWindow`
   * predicate from `domain/`; only the atomicity is a storage concern.
   */
  upsertReactionNotification(
    input: ReactionNotificationUpsert,
    windowMs: number,
  ): Promise<Result<void, AppError>>;
}
