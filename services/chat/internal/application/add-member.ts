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
 * `joinedAtSeq` is the conversation's head **at the moment of joining**, and
 * `historyBefore` filters strictly greater — so everything sent before the
 * join is at or below the mark and hidden, and the very next message, whatever
 * `seq` it lands on, is above it and visible.
 *
 * #56: this used to write `head + 1`, which bet that the next message *in this
 * conversation* would be the next `seq` in the system. `seq` is
 * `generated always as identity` — one counter for the whole table — so that
 * bet held only while no other conversation sent anything in between. On a
 * quiet system it lost every time, and the first message after a join
 * vanished; on a busy one it won by luck. The mark now needs no bet.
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
    head.value,
    ports.clock.now(),
  );
};
