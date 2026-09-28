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
 * FR-8.1, D-41: the unread count comes back with the row, read synchronously
 * out of chat's own tables rather than from a consumer, so the badge is right
 * the moment a message is stored. FR-1.3: so does the peer's *current* name,
 * read at read time and never snapshotted into chat (D-102) — a rename shows
 * in every conversation at once.
 *
 * All three of those — the count, the peer, and the last-message summary — are
 * per caller, so they are resolved in the one statement that already reads the
 * caller's rows (`conversation-repository.ts`) rather than by a port call each.
 * A list is the first screen a user opens; three round trips to Supabase where
 * one will do is three times the latency for the same plan.
 *
 * The order is the repository's (release #8, T6): "most recently spoken in, at
 * the top" is one `order by` in that same statement, and re-sorting here would
 * only be able to use what it chose to return. The `isDeleted` filter stays
 * even though the query filters `deleted_at` too — the port promises
 * conversations, not rows, and a use case that trusts an adapter to have
 * applied a domain rule is a use case that stops being true the day a second
 * adapter exists.
 */
export const listConversations = async (
  ports: { conversations: ConversationRepository },
  input: ListConversationsInput,
): Promise<Result<ConversationListEntry[], AppError>> => {
  const result = await ports.conversations.listForUser(input.userId);
  if (!result.ok) return result;
  return ok(result.value.filter((entry) => !isDeleted(entry.conversation)));
};
