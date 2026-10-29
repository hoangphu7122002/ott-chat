import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { HANDLER_NAME, type Clock, type EventStore, type NotificationRepository } from './ports.js';

/**
 * FR-8.1 — an in-app notification of a new message, one row per recipient.
 * The unread *count* is a query chat already answers synchronously (D-41,
 * `conversation_members.last_read_seq`); this consumer's job is only the
 * notification record.
 *
 * D-129: chat owns its own database and nobody else reads it, so the event
 * carries `memberIds` (every current member, the sender included).
 * Recipients are those minus the sender. An old thin event published before
 * the cut-over has no `memberIds`: it is acknowledged and ignored, not
 * failed — there is nobody to address.
 *
 * Insert-before-act (D-56): the event is claimed before any notification is
 * written, so a crash between claiming and writing is retried from
 * scratch — never claim after acting.
 */
export async function handleMessageSent(
  ports: {
    events: EventStore;
    notifications: NotificationRepository;
    clock: Clock;
  },
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  // D-121: a system message is a group change, not something anyone sent to
  // you — nobody is notified about it. Ignored explicitly, before the claim:
  // there is nothing to do, so nothing to make idempotent.
  if (event.kind === 'system') return { ok: true, value: undefined };

  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  // Thin pre-D-129 event: no member list to fan out to. Acknowledged, not failed.
  if (event.memberIds === undefined) return { ok: true, value: undefined };
  const recipients = event.memberIds.filter((id) => id !== event.senderId);

  const now = ports.clock.now();
  const notifications = recipients.map((recipientId) => ({
    id: uuidv7(now.getTime()),
    recipientId,
    conversationId: event.conversationId,
    messageId: event.messageId,
    senderId: event.senderId,
    preview: event.preview,
    createdAt: now,
  }));

  if (notifications.length === 0) return { ok: true, value: undefined };
  return ports.notifications.createMessageNotifications(notifications);
}
