import { ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Conversation } from '@chat/domain/conversation.js';
import type { ConversationRepository, UnreadCounter } from './ports.js';

export interface ListConversationsInput {
  readonly userId: string;
}

/** A conversation as one caller sees it in their list. */
export interface ConversationListing {
  readonly conversation: Conversation;
  /** FR-8.1 — messages from others above the caller's read mark. */
  readonly unreadCount: number;
}

/**
 * FR-2.2, FR-4.1: every (non-deleted) conversation the caller currently
 * belongs to. FR-8.1: each with the caller's unread count, read synchronously
 * from chat's own tables (D-41) — so it is right the moment a message is
 * stored, not when some consumer catches up. `unread` is optional like the
 * other later-release ports: absent, every count is 0.
 */
export const listConversations = async (
  ports: { conversations: ConversationRepository; unread?: UnreadCounter },
  input: ListConversationsInput,
): Promise<Result<ConversationListing[], AppError>> => {
  const result = await ports.conversations.listForUser(input.userId);
  if (!result.ok) return result;

  const counts =
    ports.unread === undefined
      ? ok(new Map<string, number>())
      : await ports.unread.unreadCounts(input.userId);
  if (!counts.ok) return counts;

  return ok(
    result.value
      .filter((conversation) => !isDeleted(conversation))
      .map((conversation) => ({ conversation, unreadCount: counts.value.get(conversation.id) ?? 0 })),
  );
};
