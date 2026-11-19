import { err, forbidden, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { historyAccess } from '@chat/domain/membership.js';
import type {
  ConversationPreferenceRepository,
  ConversationRepository,
  MembershipRepository,
} from './ports.js';

export interface DeleteConversationInput {
  readonly conversationId: string;
  readonly callerId: string;
}

/**
 * BUG-010: delete a conversation **from the caller's own list**, the way Zalo
 * does. It is a view, not data: nothing is removed, the other members see
 * exactly what they saw, and in a group the caller is still a member (a message
 * to the group still reaches them). What changes for the caller alone:
 *
 * 1. the conversation leaves their list, and
 * 2. their history is cleared up to the head at that moment — it never returns,
 *    not even when the conversation does.
 *
 * It comes back when a message newer than the clear exists, with only that
 * message and what follows. Nothing on the send path writes for this: the list
 * query derives it.
 *
 * Idempotent, and a second delete clears what arrived since. A caller who is
 * not a current member is refused (AGENTS rule 12) — deleting is not a way to
 * learn that a conversation exists.
 */
export const deleteConversationForUser = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    preferences: ConversationPreferenceRepository;
    clock: Clock;
  },
  input: DeleteConversationInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

  // D-163: a former member can tidy their read-only thread out of the list too.
  const membership = await ports.memberships.findIncludingFormer(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (historyAccess(membership.value) === null) return err(forbidden('not a member of this conversation'));

  return ports.preferences.hide(input.conversationId, input.callerId, ports.clock.now());
};
