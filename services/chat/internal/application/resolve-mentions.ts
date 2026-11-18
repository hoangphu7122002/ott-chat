import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { Conversation } from '@chat/domain/conversation.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { createMentions, mentionedUserIds, type Mention } from '@chat/domain/mention.js';
import type { MembershipRepository } from './ports.js';

/**
 * FR-5.13 — the mentions a send or an edit may store, or the reason it may not.
 * One function for both so an edit cannot mention someone a send could not.
 *
 * Beyond the body-shape rules in `createMentions` (domain), what needs the
 * conversation is checked here:
 *
 * - **Groups only.** A direct conversation has one other person; there is
 *   nobody to pick, and a "mention" there would only be a louder message.
 * - **`text` only.** A caption-less photo has no body for a token to sit in.
 * - **Each person is a live member, and not the sender.** Read from chat's own
 *   membership table (AGENTS rule 12), because a mention is a notification
 *   addressed to someone: naming a non-member would notify a stranger about a
 *   conversation they cannot open.
 *
 * `undefined` and `[]` both mean "no mentions" and answer `[]`.
 */
export const resolveMentions = async (
  ports: { memberships: MembershipRepository },
  input: {
    readonly conversation: Conversation;
    readonly kind: string;
    readonly senderId: string;
    readonly body: string;
    readonly mentions: readonly Mention[] | undefined;
  },
): Promise<Result<readonly Mention[], AppError>> => {
  if (input.mentions === undefined || input.mentions.length === 0) return ok([]);

  if (input.conversation.kind.value !== 'group')
    return err(invalid('only a group message can mention people'));
  if (input.kind !== 'text') return err(invalid('only a text message can mention people'));

  const mentions = createMentions(input.body, input.mentions);
  if (!mentions.ok) return mentions;

  for (const userId of mentionedUserIds(mentions.value)) {
    if (userId === input.senderId) return err(invalid('you cannot mention yourself'));
    const membership = await ports.memberships.find(input.conversation.id, userId);
    if (!membership.ok) return membership;
    if (membership.value === null || isMembershipDeleted(membership.value)) {
      return err(invalid('you can only mention a current member of this group'));
    }
  }
  return mentions;
};
