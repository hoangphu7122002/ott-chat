import { err, forbidden, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import type { MembershipRepository, ReadStateRepository } from './ports.js';

export interface MarkReadInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly seq: number;
}

/**
 * FR-3.7, FR-9.2 — moves the caller's own read high-water mark forward.
 *
 * The monotonic guarantee itself lives in `ReadStateRepository.markRead`
 * (`greatest()` in SQL, see `ports.ts`) — this use case never reads the
 * current mark to compare it, it only decides *whether the caller may move
 * it at all*. That decision reads the caller's own membership row, never
 * trusted from the request, the same shape `readHistory` and `sendMessage`
 * use (AGENTS rule 12): a non-member or a removed member is refused, not
 * silently turned into a no-op.
 */
export const markRead = async (
  ports: { memberships: MembershipRepository; readState: ReadStateRepository },
  input: MarkReadInput,
): Promise<Result<void, AppError>> => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  return ports.readState.markRead(input.conversationId, input.callerId, input.seq);
};
