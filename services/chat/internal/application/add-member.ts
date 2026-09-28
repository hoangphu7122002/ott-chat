import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { currentHeadSeq } from './head-seq.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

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
  ports: GroupChangePorts,
  input: AddMemberInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores, now) => {
    const noChange = ok({ value: undefined, conversationId: input.conversationId, event: null });

    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isDeleted(conversation.value)) return err(notFound('conversation'));
    if (conversation.value.kind.value !== 'group') return err(invalid('only a group has members added'));
    if (conversation.value.ownerId !== input.callerId) {
      return err(forbidden('only the owner may add a member'));
    }

    // Re-adding someone who is already in the group is a no-op, not a re-join:
    // moving their `joinedAtSeq` up to today's head would hide everything they
    // were already entitled to (FR-2.3, FR-4.3), and taking the `member` role
    // would demote an owner who adds themself. Nothing changed, so no system
    // message either (D-121).
    const existing = await stores.memberships.find(input.conversationId, input.targetUserId);
    if (!existing.ok) return existing;
    if (existing.value !== null && !isMembershipDeleted(existing.value)) return noChange;

    const head = await currentHeadSeq(stores.messages, input.conversationId);
    if (!head.ok) return head;

    const added = await stores.memberships.add(
      input.conversationId,
      input.targetUserId,
      { value: 'member' },
      head.value,
      now,
    );
    if (!added.ok) return added;

    // Written after the membership, so its `seq` is above `head.value` and the
    // new member sees the line about themself (`commitGroupChange`).
    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'members_added', actorId: input.callerId, userIds: [input.targetUserId] },
    });
  });
