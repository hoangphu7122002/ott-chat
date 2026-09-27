import { err, forbidden, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/membership.js';
import type { MembershipRepository, ReadStateRepository } from './ports.js';

export interface MarkDeliveredInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly seq: number;
}

/**
 * FR-3.7 — moves the caller's own delivery high-water mark forward. Same
 * shape as `markRead` (`mark-read.ts`), on purpose: the two are separate
 * marks with separate columns (D-09), but the authorisation question is
 * identical, so this is the whole file.
 */
export const markDelivered = async (
  ports: { memberships: MembershipRepository; readState: ReadStateRepository },
  input: MarkDeliveredInput,
): Promise<Result<void, AppError>> => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  return ports.readState.markDelivered(input.conversationId, input.callerId, input.seq);
};
