import { err, forbidden, invalid, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import type { ConversationRepository, MembershipRepository } from './ports.js';

export interface RemoveMemberInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly targetUserId: string;
}

/**
 * FR-2.4: only the owner may remove a member, and it takes effect
 * immediately — the check reads chat's own membership table, never a copy
 * (AGENTS rule 12), so the removed member's very next call sees the effect.
 * The owner cannot remove themself this way — `leave-group` is that path,
 * and it requires transferring ownership first (FR-2.5).
 */
export const removeMember = async (
  ports: { conversations: ConversationRepository; memberships: MembershipRepository; clock: Clock },
  input: RemoveMemberInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.ownerId !== input.callerId) {
    return err(forbidden('only the owner may remove a member'));
  }
  if (input.targetUserId === input.callerId) {
    return err(invalid('the owner cannot remove themself — transfer ownership and leave instead'));
  }

  const membership = await ports.memberships.find(input.conversationId, input.targetUserId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(notFound('member'));
  }

  return ports.memberships.remove(input.conversationId, input.targetUserId, ports.clock.now());
};
