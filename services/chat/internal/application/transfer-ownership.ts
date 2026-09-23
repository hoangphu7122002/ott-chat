import { err, forbidden, invalid, notFound, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import type { ConversationRepository, MembershipRepository } from './ports.js';

export interface TransferOwnershipInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly newOwnerId: string;
}

/** FR-2.7: only the current owner may transfer ownership, and only to an existing member. */
export const transferOwnership = async (
  ports: { conversations: ConversationRepository; memberships: MembershipRepository },
  input: TransferOwnershipInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.kind.value !== 'group') return err(invalid('only a group has an owner'));
  if (conversation.value.ownerId !== input.callerId) {
    return err(forbidden('only the owner may transfer ownership'));
  }
  if (input.newOwnerId === input.callerId) {
    return err(invalid('already the owner'));
  }

  const membership = await ports.memberships.find(input.conversationId, input.newOwnerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(invalid('the new owner must already be a member'));
  }

  return ports.conversations.transferOwnership(input.conversationId, input.newOwnerId);
};
