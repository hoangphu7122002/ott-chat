import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { NotificationType } from '@notification/domain/notification-type.js';
import { HANDLER_NAME, type Clock, type NotificationRepository } from './ports.js';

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
 * FR-5.13 — a recipient the message names (`mentionedUserIds`) gets a `mention`
 * notification **instead of** the ordinary one, never both: one row per
 * recipient per message. Someone named who is not a recipient (the sender, or no
 * longer a member) is ignored — `memberIds` is who is addressed, the mention list
 * only changes what they are told.
 *
 * Idempotent per (eventId, handler) (D-56): the repository claims the event and
 * writes the notifications in one transaction, so a failure rolls the claim back
 * and the redelivery does it all again. An event with nobody to notify writes
 * nothing and so claims nothing — a redelivery of it does nothing again.
 */
export async function handleMessageSent(
  ports: {
    notifications: NotificationRepository;
    clock: Clock;
  },
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  // D-121: a system message is a group change, not something anyone sent to
  // you — nobody is notified about it. There is nothing to do, so nothing to
  // make idempotent.
  if (event.kind === 'system') return { ok: true, value: undefined };

  // Thin pre-D-129 event: no member list to fan out to. Acknowledged, not failed.
  if (event.memberIds === undefined) return { ok: true, value: undefined };
  const recipients = event.memberIds.filter((id) => id !== event.senderId);

  const now = ports.clock.now();
  const mentioned = new Set(event.mentionedUserIds ?? []);
  const notifications = recipients.map((recipientId) => ({
    id: uuidv7(now.getTime()),
    type: mentioned.has(recipientId) ? NotificationType.Mention.value : NotificationType.Message.value,
    recipientId,
    conversationId: event.conversationId,
    messageId: event.messageId,
    senderId: event.senderId,
    preview: event.preview,
    createdAt: now,
  }));

  if (notifications.length === 0) return { ok: true, value: undefined };
  const written = await ports.notifications.createMessageNotifications(
    { eventId: event.eventId, handler: HANDLER_NAME },
    notifications,
  );
  return written.ok ? { ok: true, value: undefined } : written;
}
