import { err, forbidden, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { createMessageKind } from '@chat/domain/message-kind.js';
import type { Message } from '@chat/domain/message.js';
import { announceMessage } from './announce-message.js';
import type {
  ConnectionRepository,
  ConversationRepository,
  MembershipRepository,
  MessageRepository,
  SocketPoster,
} from './ports.js';

export interface SendMessageInput {
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: string;
  readonly body: string;
  readonly clientMsgId: string;
}

/**
 * FR-3.8: send a message. Idempotent on `(conversationId, clientMsgId)` —
 * that contract lives in `MessageRepository.send`, this use case only picks
 * the arguments. A removed member's send is refused, reading chat's own
 * membership table (AGENTS rule 12).
 *
 * `connections`/`poster` are **optional**: nothing deploys a real
 * `ConnectionRepository`/`SocketPoster` yet (T1/T2 of release #4, not this
 * ticket), so any caller that omits them just gets no realtime fan-out —
 * still correct, since the socket is a delivery optimisation, never the
 * system of record (D-110).
 *
 * **`sendMessage` must not fail when announcing fails.** That is why the
 * call below is `void`-ed with its own `.catch` *after* `messages.send` has
 * already produced `sent` — not inside the `try` that produces it, and
 * nothing about it can reach the `return`. A message that is in the store
 * but was not announced is FR-3.6 working as designed (the next history
 * read shows it); a message lost because a socket died would not be.
 */
export const sendMessage = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
    connections?: ConnectionRepository | undefined;
    poster?: SocketPoster | undefined;
    clock: Clock;
  },
  input: SendMessageInput,
): Promise<Result<Message, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));

  const membership = await ports.memberships.find(input.conversationId, input.senderId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const kind = createMessageKind(input.kind);
  if (!kind.ok) return kind;

  const sent = await ports.messages.send(
    input.conversationId,
    input.senderId,
    kind.value,
    input.body,
    input.clientMsgId,
    ports.clock.now(),
  );
  if (!sent.ok) return sent;

  const { connections, poster } = ports;
  if (connections !== undefined && poster !== undefined) {
    void announceMessage(
      { memberships: ports.memberships, connections, poster },
      { conversationId: input.conversationId, message: sent.value },
    ).catch(() => {
      // `announceMessage` already turns a failed post into "forget and
      // move on" — this only guards against something it did not: a
      // rejection from the membership/connection lookups themselves.
    });
  }

  return sent;
};
