import { ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted } from '@chat/domain/conversation.js';
import type { ConversationListEntry, ConversationRepository } from './ports.js';

export interface ListConversationsInput {
  readonly userId: string;
}

/**
 * FR-2.2, FR-4.1: every (non-deleted) conversation the caller currently belongs
 * to, each with the summary its list row needs — newest activity first.
 *
 * The order is the repository's (release #8, T6): "most recently spoken in, at
 * the top" is one `order by` in the statement that already reads the rows, and
 * re-sorting here would only be able to use what that statement chose to
 * return. The `isDeleted` filter stays even though the query filters
 * `deleted_at` too — the port promises conversations, not rows, and a use case
 * that trusts an adapter to have applied a domain rule is a use case that stops
 * being true the day a second adapter exists.
 */
export const listConversations = async (
  ports: { conversations: ConversationRepository },
  input: ListConversationsInput,
): Promise<Result<ConversationListEntry[], AppError>> => {
  const result = await ports.conversations.listForUser(input.userId);
  if (!result.ok) return result;
  return ok(result.value.filter((entry) => !isDeleted(entry.conversation)));
};
