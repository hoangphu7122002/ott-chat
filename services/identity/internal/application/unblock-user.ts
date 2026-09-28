import type { AppError, Result } from '@ott/kernel';
import type { BlockRepository, Clock } from './ports.js';

export interface UnblockUserInput {
  readonly blockerId: string;
  readonly blockedId: string;
}

/**
 * D-120: lift a block. Idempotent. The friendship it ended does not come
 * back: being friends again takes a new request and a new yes.
 */
export const unblockUser = async (
  ports: { blocks: BlockRepository; clock: Clock },
  input: UnblockUserInput,
): Promise<Result<void, AppError>> =>
  ports.blocks.unblock(input.blockerId, input.blockedId, ports.clock.now());
