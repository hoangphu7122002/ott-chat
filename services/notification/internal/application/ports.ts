import type { AppError, Clock, Result } from '@ott/kernel';

export type { Clock };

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

/**
 * What this consumer needs from chat's membership table to fan a `MessageSent`
 * event out to recipients. A cross-schema *read* (D-06) — chat owns
 * `conversation_members`, but reading it does not reach into chat's
 * `internal/` (rule 4 is about code, not about tables in a shared database).
 */
export interface ConversationMembership {
  /** Active (non-removed) member ids, excluding `excludingUserId` (the sender). */
  listActiveRecipients(conversationId: string, excludingUserId: string): Promise<Result<string[], AppError>>;
}

export interface MessageNotification {
  readonly id: string;
  readonly recipientId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly senderId: string;
  readonly preview: string;
  readonly createdAt: Date;
}

/** The row a reaction notification reads back before deciding whether to coalesce. */
export interface ReactionNotificationRecord {
  readonly id: string;
  readonly updatedAt: Date;
}

export interface NewReactionNotification {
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

  /** The most recent, still-open reaction notification for this (recipient, message) pair, if any. */
  findLatestReactionNotification(
    recipientId: string,
    messageId: string,
  ): Promise<Result<ReactionNotificationRecord | undefined, AppError>>;

  createReactionNotification(input: NewReactionNotification): Promise<Result<void, AppError>>;

  /** FR-8.2 — merges a new reaction into an existing notification instead of creating a second one. */
  mergeReactionNotification(
    id: string,
    reactorId: string,
    reaction: string,
    now: Date,
  ): Promise<Result<void, AppError>>;
}
