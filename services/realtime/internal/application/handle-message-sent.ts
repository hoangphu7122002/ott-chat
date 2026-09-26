import type { AppError, Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { announceMessage } from './announce-message.js';
import {
  HANDLER_NAME,
  type ConnectionPoster,
  type ConnectionRepository,
  type EventStore,
  type MembershipRepository,
  type MessageRepository,
} from './ports.js';

/**
 * The realtime consumer's one job: give `announceMessage` (moved here from
 * `chat`, unchanged in behaviour) a caller. Insert-before-act (D-56): the
 * event is claimed before anything else, so a crash between claiming and
 * announcing is retried from scratch — never claim after acting.
 *
 * `MessageSentEvent` carries only a truncated `preview` — never enough to
 * rebuild the socket's `MessageDto` (release #4 T0's contract: the socket
 * carries the *same* shape the HTTP route returns, never a variant). So
 * this reads the authoritative row from chat's own `messages` table by id
 * first (`MessageRepository`, a D-06 cross-schema read) rather than guessing
 * one from the event.
 *
 * A message not found (already retracted/deleted between publish and this
 * consumer running, or a poisoned test event) is not this consumer's error
 * to fail the batch over — there is nothing to announce, so it is a no-op,
 * the same "acceptable emptiness" `announceMessage` already treats an empty
 * connection list as.
 */
export async function handleMessageSent(
  ports: {
    events: EventStore;
    messages: MessageRepository;
    memberships: MembershipRepository;
    connections: ConnectionRepository;
    poster: ConnectionPoster;
  },
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  const message = await ports.messages.findById(event.messageId);
  if (!message.ok) return message;
  if (message.value === null) return { ok: true, value: undefined };

  return announceMessage(ports, { conversationId: event.conversationId, message: message.value });
}
