import { err, forbidden, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import { createGroupAvatar } from '@chat/domain/group-avatar.js';
import { commitGroupChange, type GroupChangePorts } from './commit-group-change.js';

export interface ChangeGroupAvatarInput {
  readonly conversationId: string;
  readonly callerId: string;
  /** `null` clears the avatar. */
  readonly avatarUrl: string | null;
}

/**
 * FR-2.6: only the owner may change a group's avatar. D-121: with an
 * `avatar_changed` line, in one transaction — clearing it included, which is a
 * change too. The line carries no URL: a client shows the group's current
 * avatar, the same way it shows current names.
 */
export const changeGroupAvatar = async (
  ports: GroupChangePorts,
  input: ChangeGroupAvatarInput,
): Promise<Result<void, AppError>> =>
  commitGroupChange(ports, async (stores) => {
    const conversation = await stores.conversations.findById(input.conversationId);
    if (!conversation.ok) return conversation;
    if (isDeleted(conversation.value)) return err(notFound('conversation'));
    if (conversation.value.kind.value !== 'group') return err(invalid('only a group has an avatar'));
    if (conversation.value.ownerId !== input.callerId) {
      return err(forbidden('only the owner may change the group avatar'));
    }

    const avatar = createGroupAvatar(input.avatarUrl);
    if (!avatar.ok) return avatar;

    const changed = await stores.conversations.changeGroupAvatar(input.conversationId, avatar.value);
    if (!changed.ok) return changed;

    return ok({
      value: undefined,
      conversationId: input.conversationId,
      event: { type: 'avatar_changed', actorId: input.callerId },
      conversationChanged: true,
    });
  });
