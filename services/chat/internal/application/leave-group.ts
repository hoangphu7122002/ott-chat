import { appError, err, notFound, ErrorCode, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import type { ConversationRepository, MembershipRepository } from './ports.js';

export interface LeaveGroupInput {
  readonly conversationId: string;
  readonly userId: string;
}

/** FR-2.5: an owner must transfer ownership before leaving. Anyone else may leave freely. */
export const leaveGroup = async (
  ports: { conversations: ConversationRepository; memberships: MembershipRepository; clock: Clock },
  input: LeaveGroupInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));

  const membership = await ports.memberships.find(input.conversationId, input.userId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(notFound('member'));
  }

  if (conversation.value.ownerId === input.userId) {
    return err(appError(ErrorCode.Conflict, 'the owner must transfer ownership before leaving'));
  }

  return ports.memberships.remove(input.conversationId, input.userId, ports.clock.now());
};
