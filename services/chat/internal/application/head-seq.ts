import { ok, type AppError, type Result } from '@ott/kernel';
import type { MessageRepository } from './ports.js';

/**
 * The seq of the newest message in a conversation, or `0` when there are
 * none yet. A joining member's `joinedAtSeq` is one past this, so
 * `historyBefore`'s "never below `joinedAtSeq`" contract hides everything
 * sent before they joined (FR-2.3) while still showing the very next message.
 */
export const currentHeadSeq = async (
  messages: MessageRepository,
  conversationId: string,
): Promise<Result<number, AppError>> => {
  const newest = await messages.historyBefore(conversationId, null, 0, 1);
  if (!newest.ok) return newest;
  return ok(newest.value[0]?.seq ?? 0);
};
