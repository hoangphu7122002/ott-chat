import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { COALESCE_WINDOW_MS, withinCoalesceWindow } from '@notification/domain/coalesce-window.js';
import { shouldNotifyReaction } from '@notification/domain/reaction-notice.js';
import { HANDLER_NAME, type Clock, type EventStore, type NotificationRepository } from './ports.js';

/**
 * FR-8.2 — notify when someone reacts to your message, coalescing several
 * reactions close together into one row instead of one notification per tap.
 *
 * Insert-before-act (D-56), same as `handleMessageSent`: the event is
 * claimed first, and only a `'claimed'` result goes on to read or write a
 * notification.
 */
export async function handleReactionAdded(
  ports: { events: EventStore; notifications: NotificationRepository; clock: Clock },
  event: ReactionAddedEvent,
  windowMs: number = COALESCE_WINDOW_MS,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (!shouldNotifyReaction(event)) return { ok: true, value: undefined };

  const now = ports.clock.now();
  const existing = await ports.notifications.findLatestReactionNotification(
    event.recipientId,
    event.messageId,
  );
  if (!existing.ok) return existing;

  if (existing.value !== undefined && withinCoalesceWindow(existing.value.updatedAt, now, windowMs)) {
    return ports.notifications.mergeReactionNotification(
      existing.value.id,
      event.reactorId,
      event.reaction,
      now,
    );
  }

  return ports.notifications.createReactionNotification({
    id: uuidv7(now.getTime()),
    recipientId: event.recipientId,
    conversationId: event.conversationId,
    messageId: event.messageId,
    reactorId: event.reactorId,
    reaction: event.reaction,
    now,
  });
}
