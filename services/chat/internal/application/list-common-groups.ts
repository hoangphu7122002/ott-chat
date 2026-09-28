import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import type { CommonGroupsReader, ConversationListEntry, ConversationRepository } from './ports.js';

export interface ListCommonGroupsInput {
  readonly userId: string;
  readonly otherUserId: string;
}

/**
 * `GET /conversations?commonWith=<userId>` (release #11 B3, the profile's
 * "groups in common"): live groups the caller and `otherUserId` are both
 * current members of. Asking about yourself is INVALID.
 *
 * The rows are the caller's own list entries (`listForUser`), narrowed to the
 * common ids — so each carries the same summary and unread count as in the
 * plain list, from the one statement that already computes them, and a
 * group the caller is not in can never appear.
 */
export const listCommonGroups = async (
  ports: { conversations: ConversationRepository; commonGroups: CommonGroupsReader },
  input: ListCommonGroupsInput,
): Promise<Result<ConversationListEntry[], AppError>> => {
  if (input.userId === input.otherUserId) return err(invalid('commonWith must be another user'));

  const common = await ports.commonGroups.groupIdsInCommon(input.userId, input.otherUserId);
  if (!common.ok) return common;
  if (common.value.size === 0) return ok([]);

  const listed = await ports.conversations.listForUser(input.userId);
  if (!listed.ok) return listed;

  return ok(
    listed.value.filter(
      ({ conversation }) =>
        common.value.has(conversation.id) && !isDeleted(conversation) && conversation.kind.value === 'group',
    ),
  );
};
