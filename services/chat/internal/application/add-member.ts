import { err, forbidden, invalid, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { currentHeadSeq } from './head-seq.js';
import type { ConversationRepository, MembershipRepository, MessageRepository } from './ports.js';

export interface AddMemberInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly targetUserId: string;
}

/**
 * FR-2.3: only the owner of a group may add a member. The new member's
 * `joinedAtSeq` is set from the conversation's current head, so they see
 * nothing sent before they joined.
 */
export const addMember = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
    clock: Clock;
  },
  input: AddMemberInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.kind.value !== 'group') return err(invalid('only a group has members added'));
  if (conversation.value.ownerId !== input.callerId) {
    return err(forbidden('only the owner may add a member'));
  }

  const head = await currentHeadSeq(ports.messages, input.conversationId);
  if (!head.ok) return head;

  return ports.memberships.add(
    input.conversationId,
    input.targetUserId,
    { value: 'member' },
    head.value + 1,
    ports.clock.now(),
  );
};
