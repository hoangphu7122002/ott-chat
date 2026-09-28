import { uuidv7, type AppError, type Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import {
  HANDLER_NAME,
  type Clock,
  type ConversationMembership,
  type EventStore,
  type NotificationRepository,
} from './ports.js';

/**
 * FR-8.1 — an in-app notification of a new message, one row per active
 * recipient. The unread *count* is a query chat already answers
 * synchronously (D-41, `conversation_members.last_read_seq`); this consumer's
 * job is only the notification record.
 *
 * `MessageSentEvent` carries no recipient list — recipients are "every
 * active member of the conversation except the sender", read from chat's
 * membership table (D-06 cross-schema read).
 *
 * Insert-before-act (D-56): the event is claimed before any notification is
 * written, so a crash between claiming and writing is retried from
 * scratch — never claim after acting.
 */
export async function handleMessageSent(
  ports: {
    events: EventStore;
    membership: ConversationMembership;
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

  const recipients = await ports.membership.listActiveRecipients(event.conversationId, event.senderId);
  if (!recipients.ok) return recipients;

  const now = ports.clock.now();
  const notifications = recipients.value.map((recipientId) => ({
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
