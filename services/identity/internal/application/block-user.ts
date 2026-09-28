import { err, invalid, notFound, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@identity/domain/profile.js';
import type { BlockRepository, Clock, FriendRequestRepository, ProfileRepository } from './ports.js';

export interface BlockUserInput {
  readonly blockerId: string;
  readonly blockedId: string;
}

/**
 * D-120: block someone. Ends any friendship and any pending request between
 * the two, whoever sent it. Idempotent.
 *
 * The block is written **first**: from that instant `chat` refuses the direct
 * conversation and a new request is refused, even if ending the old row then
 * fails. A retry of the same call finishes the job, since both steps are
 * idempotent.
 */
export const blockUser = async (
  ports: {
    blocks: BlockRepository;
    requests: FriendRequestRepository;
    profiles: ProfileRepository;
    clock: Clock;
  },
  input: BlockUserInput,
): Promise<Result<void, AppError>> => {
  if (input.blockerId === input.blockedId) return err(invalid('cannot block yourself'));

  const target = await ports.profiles.findById(input.blockedId);
  if (!target.ok) return target;
  if (isDeleted(target.value)) return err(notFound('profile'));

  const now = ports.clock.now();
  const blocked = await ports.blocks.block(input.blockerId, input.blockedId, now);
  if (!blocked.ok) return blocked;
  return ports.requests.endBetween(input.blockerId, input.blockedId, now);
};
