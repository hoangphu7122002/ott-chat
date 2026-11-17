import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { createGroupName } from '@chat/domain/group-name.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

export interface RenameGroupInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly name: string;
}

/** FR-2.6: only the owner may rename a group. D-121: with a `renamed` line, in one transaction. */
export const renameGroup = async (
  ports: GroupChangePorts,
  input: RenameGroupInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isDeleted(conversation.value)) return err(notFound('conversation'));
    if (conversation.value.kind.value !== 'group') return err(invalid('only a group can be renamed'));
    if (conversation.value.ownerId !== input.callerId) {
      return err(forbidden('only the owner may rename the group'));
    }

    const name = createGroupName(input.name);
    if (!name.ok) return name;

    const renamed = await stores.conversations.renameGroup(input.conversationId, name.value);
    if (!renamed.ok) return renamed;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'renamed', actorId: input.callerId, name: name.value.value },
      conversationChanged: true,
    });
  });
