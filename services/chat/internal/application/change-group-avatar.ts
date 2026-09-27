import { err, forbidden, invalid, notFound, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { createGroupAvatar } from '@chat/domain/group-avatar.js';
import type { ConversationRepository } from './ports.js';

export interface ChangeGroupAvatarInput {
  readonly conversationId: string;
  readonly callerId: string;
  /** `null` clears the avatar. */
  readonly avatarUrl: string | null;
}

/** FR-2.6: only the owner may change a group's avatar. */
export const changeGroupAvatar = async (
  ports: { conversations: ConversationRepository },
  input: ChangeGroupAvatarInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.kind.value !== 'group') return err(invalid('only a group has an avatar'));
  if (conversation.value.ownerId !== input.callerId) {
    return err(forbidden('only the owner may change the group avatar'));
  }

  const avatar = createGroupAvatar(input.avatarUrl);
  if (!avatar.ok) return avatar;

  return ports.conversations.changeGroupAvatar(input.conversationId, avatar.value);
};
