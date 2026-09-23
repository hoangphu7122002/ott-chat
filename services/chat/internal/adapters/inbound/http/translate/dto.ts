import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { ConversationDto } from '@chat/contract/api/conversation.js';
import type { MemberDto } from '@chat/contract/api/member.js';
import type { MessageDto, MessagePageDto } from '@chat/contract/api/message.js';

export type { ConversationDto, MemberDto, MessageDto, MessagePageDto };

export const toConversationDto = (conversation: Conversation): ConversationDto => ({
  id: conversation.id,
  kind: conversation.kind.value,
  name: conversation.groupName?.value ?? null,
  ownerId: conversation.ownerId,
  createdAt: conversation.createdAt.toISOString(),
});

export const toMemberDto = (membership: Membership): MemberDto => ({
  userId: membership.userId,
  role: membership.role.value,
  joinedAtSeq: membership.joinedAtSeq,
});

export const toMessageDto = (message: Message): MessageDto => ({
  id: message.id,
  conversationId: message.conversationId,
  senderId: message.senderId,
  kind: message.kind.value,
  body: message.body,
  clientMsgId: message.clientMsgId,
  seq: message.seq,
  createdAt: message.createdAt.toISOString(),
});

/**
 * `historyBefore` returns at most `limit` messages, newest first (see
 * `MessageRepository` in `application/ports.ts`). A full page means there may
 * be more before it — the cursor for the next page is the oldest item's
 * `seq`. A short page is the end of history: `nextBeforeSeq` is `null`.
 */
export const toMessagePageDto = (messages: readonly Message[], limit: number): MessagePageDto => {
  const oldest = messages[messages.length - 1];
  const nextBeforeSeq = messages.length === limit && oldest !== undefined ? oldest.seq : null;
  return { items: messages.map(toMessageDto), nextBeforeSeq };
};
