import { err, forbidden, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { createMessageKind } from '@chat/domain/message-kind.js';
import type { Message } from '@chat/domain/message.js';
import type { ConversationRepository, MembershipRepository, MessageRepository } from './ports.js';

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
 */
export const sendMessage = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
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

  return ports.messages.send(
    input.conversationId,
    input.senderId,
    kind.value,
    input.body,
    input.clientMsgId,
    ports.clock.now(),
  );
};
