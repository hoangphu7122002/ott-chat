import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { blockedError } from '@chat/domain/block.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { BlockChecker } from './ports.js';

/**
 * D-120: a send in a **direct** conversation where either person has blocked
 * the other is refused, 403 `BLOCKED`, the same either way. A group is never
 * checked — blocks do not reach groups, as in Zalo.
 *
 * `blocks` absent **fails closed** for a direct conversation: an environment
 * that was not given the check must refuse, never quietly let a blocked pair
 * talk. (Every deployed and dev wiring provides it.)
 */
export const refuseAcrossBlock = async (
  blocks: BlockChecker | undefined,
  conversation: Conversation,
  senderId: string,
): Promise<Result<void, AppError>> => {
  if (conversation.directKey === null) return ok(undefined);

  // The key *is* the pair (`least:greatest`, domain/direct-key.ts).
  const [a, b] = conversation.directKey.split(':');
  const peer = a === senderId ? b : b === senderId ? a : undefined;
  if (peer === undefined) return ok(undefined); // not one of the pair: membership has already refused

  if (blocks === undefined) {
    return err(appError(ErrorCode.Internal, 'block check is not configured in this environment'));
  }
  const blocked = await blocks.blockedBetween(senderId, peer);
  if (!blocked.ok) return blocked;
  return blocked.value ? err(blockedError()) : ok(undefined);
};
