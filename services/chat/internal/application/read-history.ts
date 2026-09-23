import { err, forbidden, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { MembershipRepository, MessageRepository } from './ports.js';

export interface ReadHistoryInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly beforeSeq: number | null;
  readonly limit: number;
}

/**
 * FR-3.2: a page of history, newest-first, before a cursor. FR-2.3: a
 * member sees history only from their own `joinedAtSeq` onward — read from
 * the caller's own membership row, never trusted from the request, so a
 * removed member (deleted membership) is refused rather than floored at 0
 * (AGENTS rule 12).
 */
export const readHistory = async (
  ports: { memberships: MembershipRepository; messages: MessageRepository },
  input: ReadHistoryInput,
): Promise<Result<Message[], AppError>> => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  return ports.messages.historyBefore(
    input.conversationId,
    input.beforeSeq,
    membership.value.joinedAtSeq,
    input.limit,
  );
};
