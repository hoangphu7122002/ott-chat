import { err, forbidden, invalid, notFound, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { createGroupName } from '@chat/domain/group-name.js';
import type { ConversationRepository } from './ports.js';

export interface RenameGroupInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly name: string;
}

/** FR-2.6: only the owner may rename a group. */
export const renameGroup = async (
  ports: { conversations: ConversationRepository },
  input: RenameGroupInput,
): Promise<Result<void, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isDeleted(conversation.value)) return err(notFound('conversation'));
  if (conversation.value.kind.value !== 'group') return err(invalid('only a group can be renamed'));
  if (conversation.value.ownerId !== input.callerId) {
    return err(forbidden('only the owner may rename the group'));
  }

  const name = createGroupName(input.name);
  if (!name.ok) return name;

  return ports.conversations.renameGroup(input.conversationId, name.value);
};
