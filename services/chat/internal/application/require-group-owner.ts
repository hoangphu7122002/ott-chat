import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import type { ConversationRepository } from './ports.js';

/**
 * FR-2.6: only a live group's owner may change its avatar. The same check
 * `changeGroupAvatar` makes, made here first so a non-owner is refused before
 * anything is signed or looked up.
 */
export const requireGroupOwner = async (
  conversations: ConversationRepository,
  conversationId: string,
  callerId: string,
): Promise<Result<void, AppError>> => {
  const conversation = await conversations.findById(conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.kind.value !== 'group') return err(invalid('only a group has an avatar'));
  if (conversation.value.ownerId !== callerId) {
    return err(forbidden('only the owner may change the group avatar'));
  }
  return ok(undefined);
};
