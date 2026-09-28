import { appError, err, notFound, ok, ErrorCode, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

export interface LeaveGroupInput {
  readonly conversationId: string;
  readonly userId: string;
}

/**
 * FR-2.5: an owner must transfer ownership before leaving. Anyone else may
 * leave freely. D-121: the leave and its `member_left` line are one
 * transaction.
 */
export const leaveGroup = async (
  ports: GroupChangePorts,
  input: LeaveGroupInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores, now) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isDeleted(conversation.value)) return err(notFound('conversation'));

    const membership = await stores.memberships.find(input.conversationId, input.userId);
    if (!membership.ok) return membership;
    if (membership.value === null || isMembershipDeleted(membership.value)) {
      return err(notFound('member'));
    }

    if (conversation.value.ownerId === input.userId) {
      return err(appError(ErrorCode.Conflict, 'the owner must transfer ownership before leaving'));
    }

    const removed = await stores.memberships.remove(input.conversationId, input.userId, now);
    if (!removed.ok) return removed;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'member_left', actorId: input.userId },
    });
  });
