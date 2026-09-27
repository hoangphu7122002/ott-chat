import { ok, type AppError, type Result } from '@ott/kernel';
import type { MessageRepository } from './ports.js';

/**
 * The seq of the newest message in a conversation, or `0` when there are
 * none yet. A joining member's `joinedAtSeq` **is** this value, and
 * `historyBefore` filters strictly greater — so everything sent before the
 * join is at or below the mark and hidden (FR-2.3), and the next message,
 * whatever `seq` it lands on, is above it and shown.
 *
 * #56: this said "one past this", which assumed the next message in *this*
 * conversation would be the next `seq` in the system. `seq` counts the whole
 * table, so that only held when nothing else was being said anywhere.
 */
export const currentHeadSeq = async (
  messages: MessageRepository,
  conversationId: string,
): Promise<Result<number, AppError>> => {
  const newest = await messages.historyBefore(conversationId, null, 0, 1);
  if (!newest.ok) return newest;
  return ok(newest.value[0]?.seq ?? 0);
};
