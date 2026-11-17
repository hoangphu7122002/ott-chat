import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

export interface TransferOwnershipInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly newOwnerId: string;
}

/**
 * FR-2.7: only the current owner may transfer ownership, and only to an
 * existing member. D-121: with an `owner_transferred` line, in one
 * transaction.
 */
export const transferOwnership = async (
  ports: GroupChangePorts,
  input: TransferOwnershipInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isDeleted(conversation.value)) return err(notFound('conversation'));
    if (conversation.value.kind.value !== 'group') return err(invalid('only a group has an owner'));
    if (conversation.value.ownerId !== input.callerId) {
      return err(forbidden('only the owner may transfer ownership'));
    }
    if (input.newOwnerId === input.callerId) {
      return err(invalid('already the owner'));
    }

    const membership = await stores.memberships.find(input.conversationId, input.newOwnerId);
    if (!membership.ok) return membership;
    if (membership.value === null || isMembershipDeleted(membership.value)) {
      return err(invalid('the new owner must already be a member'));
    }

    const transferred = await stores.conversations.transferOwnership(input.conversationId, input.newOwnerId);
    if (!transferred.ok) return transferred;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'owner_transferred', actorId: input.callerId, userId: input.newOwnerId },
      conversationChanged: true,
    });
  });
