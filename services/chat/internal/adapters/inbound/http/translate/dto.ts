import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { ConversationDto } from '@chat/contract/api/conversation.js';
import type { MemberDto } from '@chat/contract/api/member.js';
import type { MessageDto, MessagePageDto, ReactionSummaryDto } from '@chat/contract/api/message.js';

export type { ConversationDto, MemberDto, MessageDto, MessagePageDto };

/** What only a per-caller read knows. Defaults are what a create/open response can say. */
export interface ConversationView {
  readonly unreadCount: number;
  readonly peerUserId: string | null;
  readonly peerDisplayName: string | null;
}

const NO_VIEW: ConversationView = { unreadCount: 0, peerUserId: null, peerDisplayName: null };

export const toConversationDto = (
  conversation: Conversation,
  view: ConversationView = NO_VIEW,
): ConversationDto => ({
  id: conversation.id,
  kind: conversation.kind.value,
  name: conversation.groupName?.value ?? null,
  avatarUrl: conversation.avatarUrl,
  ownerId: conversation.ownerId,
  createdAt: conversation.createdAt.toISOString(),
  unreadCount: view.unreadCount,
  peerUserId: view.peerUserId,
  peerDisplayName: view.peerDisplayName,
});

export const toMemberDto = (
  membership: Membership & { readonly displayName?: string | null },
): MemberDto => ({
  userId: membership.userId,
  displayName: membership.displayName ?? null,
  role: membership.role.value,
  joinedAtSeq: membership.joinedAtSeq,
  lastReadSeq: membership.lastReadSeq,
});

/**
 * `historyBefore` returns at most `limit` messages, newest first (see
 * `MessageRepository` in `application/ports.ts`). A full page means there may
 * be more before it — the cursor for the next page is the oldest item's
 * `seq`. A short page is the end of history: `nextBeforeSeq` is `null`.
 */
export const toMessagePageDto = (
  messages: readonly Message[],
  limit: number,
  reactionsByMessageId?: ReadonlyMap<string, readonly ReactionSummaryDto[]>,
): MessagePageDto => {
  const oldest = messages[messages.length - 1];
  const nextBeforeSeq = messages.length === limit && oldest !== undefined ? oldest.seq : null;
  return {
    items: messages.map((message) => toMessageDto(message, reactionsByMessageId?.get(message.id))),
    nextBeforeSeq,
  };
};

/** Re-exported: it lives in `adapters/translate/` so the socket poster may use it too. */
export { toMessageDto };
