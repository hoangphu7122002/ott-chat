import { ok, type AppError, type Result } from '@ott/kernel';
import { isDeleted, type Conversation } from '@chat/domain/conversation.js';
import { peerOf } from '@chat/domain/direct-key.js';
import type { ConversationRepository, UnreadCounter, UserDirectory } from './ports.js';

export interface ListConversationsInput {
  readonly userId: string;
}

/** A conversation as one caller sees it in their list. */
export interface ConversationListing {
  readonly conversation: Conversation;
  /** FR-8.1 — messages from others above the caller's read mark. */
  readonly unreadCount: number;
  /** A direct conversation's other person, so two of them can be told apart (UC-01). `null` for a group. */
  readonly peerUserId: string | null;
  /** Their current name (FR-1.3), read at list time; `null` without a directory or a profile. */
  readonly peerDisplayName: string | null;
}

/**
 * FR-2.2, FR-4.1: every (non-deleted) conversation the caller currently
 * belongs to. FR-8.1: each with the caller's unread count, read synchronously
 * from chat's own tables (D-41) — so it is right the moment a message is
 * stored, not when some consumer catches up. `unread` is optional like the
 * other later-release ports: absent, every count is 0.
 */
export const listConversations = async (
  ports: { conversations: ConversationRepository; unread?: UnreadCounter; directory?: UserDirectory },
  input: ListConversationsInput,
): Promise<Result<ConversationListing[], AppError>> => {
  const result = await ports.conversations.listForUser(input.userId);
  if (!result.ok) return result;

  const counts =
    ports.unread === undefined
      ? ok(new Map<string, number>())
      : await ports.unread.unreadCounts(input.userId);
  if (!counts.ok) return counts;

  const live = result.value.filter((conversation) => !isDeleted(conversation));
  const peers = new Map(
    live.map((conversation) => [
      conversation.id,
      conversation.directKey === null ? null : peerOf(conversation.directKey, input.userId),
    ]),
  );

  // Names are a courtesy, as in `listMembers`: a missing or failing directory
  // leaves peers nameless rather than failing the list.
  const peerIds = [...new Set([...peers.values()].filter((id): id is string => id !== null))];
  const names =
    ports.directory === undefined || peerIds.length === 0
      ? undefined
      : await ports.directory.displayNames(peerIds);
  const nameOf = names?.ok === true ? names.value : new Map<string, string>();

  return ok(
    live.map((conversation) => {
      const peerUserId = peers.get(conversation.id) ?? null;
      return {
        conversation,
        unreadCount: counts.value.get(conversation.id) ?? 0,
        peerUserId,
        peerDisplayName: peerUserId === null ? null : (nameOf.get(peerUserId) ?? null),
      };
    }),
  );
};
