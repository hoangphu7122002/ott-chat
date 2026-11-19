import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { COALESCE_WINDOW_MS } from '@notification/domain/coalesce-window.js';
import { shouldNotifyReaction } from '@notification/domain/reaction-notice.js';
import { HANDLER_NAME, type Clock, type NotificationRepository } from './ports.js';

/**
 * FR-8.2 — notify when someone reacts to your message, coalescing several
 * reactions close together into one row instead of one notification per tap.
 *
 * Idempotent per (eventId, handler) (D-56), same as `handleMessageSent`: the
 * repository claims the event and coalesces or creates the row in one
 * transaction, so a failure rolls the claim back and the redelivery retries. The coalesce-or-create decision and its atomicity both live
 * behind `NotificationRepository.upsertReactionNotification` — two
 * concurrent deliveries of two *different* `ReactionAdded` events for the
 * same message must not each decide "nothing to merge into" and both
 * create a row, and that can only be guaranteed inside one transaction at
 * the storage layer, not by reading here and writing there.
 */
export async function handleReactionAdded(
  ports: { notifications: NotificationRepository; clock: Clock },
  event: ReactionAddedEvent,
  windowMs: number = COALESCE_WINDOW_MS,
): Promise<Result<void, AppError>> {
  if (!shouldNotifyReaction(event)) return { ok: true, value: undefined };

  const now = ports.clock.now();
  const written = await ports.notifications.upsertReactionNotification(
    { eventId: event.eventId, handler: HANDLER_NAME },
    {
      id: uuidv7(now.getTime()),
      recipientId: event.recipientId,
      conversationId: event.conversationId,
      messageId: event.messageId,
      reactorId: event.reactorId,
      reaction: event.reaction,
      now,
    },
    windowMs,
  );
  return written.ok ? { ok: true, value: undefined } : written;
}
