import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Message } from '@chat/domain/message.js';
import type { GroupInviteView } from '@chat/application/group-invite.js';
import type { ConversationMembers } from '@chat/application/list-members.js';
import type { ConversationListEntry, LastMessageSummary, NamedMembership } from '@chat/application/ports.js';
import type { ConversationDto } from '@chat/contract/api/conversation.js';
import type { GroupInviteDto } from '@chat/contract/api/group-invite.js';
import type { MemberDto, MemberPageDto } from '@chat/contract/api/member.js';
import type { MessageDto, MessagePageDto, ReactionSummaryDto } from '@chat/contract/api/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';

export type { ConversationDto, MemberDto, MemberPageDto, MessageDto, MessagePageDto };

/**
 * At most this many characters of a body reach a list row. The row itself is one
 * line and ellipsises in CSS; this is about what crosses the wire, so a
 * five-thousand-word message does not cost five thousand words on a screen that
 * shows forty of them.
 */
const PREVIEW_MAX_CHARS = 120;

/**
 * The one line a conversation row shows under the name (release #8, T6).
 *
 * Three rules, in the order they win:
 *
 * 1. **Retracted beats everything.** `message-dto.ts` empties `body` at this
 *    same boundary for exactly this reason (FR-5.6, FR-7.2), and a preview is
 *    the easiest place in the system to put it back by accident. It never sees
 *    the body at all — `ConversationRepository` does not return one for a
 *    retracted message. The wording matches what `MessageBubble` already
 *    renders, so the list and the thread agree.
 * 2. **A message that is not `text` has no body** (FR-5.2 … FR-5.4, release
 *    #6): the content is an attachment, and `body` is empty by domain rule. An
 *    empty second line reads as a bug, so the preview says what the message is.
 * 3. Otherwise the body, with runs of whitespace collapsed — a pasted message
 *    full of newlines must not turn one row into a tall one, and the row cannot
 *    show them anyway.
 */
const toPreview = (last: LastMessageSummary): string => {
  if (last.retracted) return 'Message retracted';

  switch (last.kind.value) {
    // D-121: the server never renders a system sentence — the UI is
    // bilingual. `lastMessageSystem` carries the event; the preview is empty.
    case 'system':
      return '';
    case 'image':
      return 'Photo';
    case 'video':
      return 'Video';
    case 'document':
      return 'File';
    case 'audio':
      return 'Voice message';
    case 'text':
      break;
  }

  const collapsed = last.body.replace(/\s+/g, ' ').trim();
  return collapsed.length <= PREVIEW_MAX_CHARS
    ? collapsed
    : `${collapsed.slice(0, PREVIEW_MAX_CHARS - 1).trimEnd()}…`;
};

/**
 * A conversation on the wire, with or without its list summary.
 *
 * Both shapes go through one function on purpose. `POST /conversations` answers
 * with a conversation that has just been created and therefore has no messages,
 * and `GET /conversations` answers with list entries — two functions would mean
 * two places that decide what `unreadCount` is when there is nothing to count,
 * and they would eventually disagree. One argument, not two, because the
 * list-entry form is passed straight to `Array.prototype.map`, which would hand
 * a second parameter the element's index.
 *
 * A bare `Conversation` is not "unknown activity": it is a conversation nobody
 * has spoken in yet. `null`, `null`, `null`, `0` is the true answer for it.
 */
export const toConversationDto = (input: Conversation | ConversationListEntry): ConversationDto => {
  const entry: ConversationListEntry =
    'conversation' in input
      ? input
      : { conversation: input, lastMessage: null, unreadCount: 0, directPeer: null };
  const { conversation, lastMessage } = entry;

  return {
    id: conversation.id,
    kind: conversation.kind.value,
    name: conversation.groupName?.value ?? null,
    avatarUrl: conversation.avatarUrl,
    ownerId: conversation.ownerId,
    createdAt: conversation.createdAt.toISOString(),

    lastMessageAt: lastMessage === null ? null : lastMessage.createdAt.toISOString(),
    lastMessagePreview: lastMessage === null ? null : toPreview(lastMessage),
    lastMessageSenderId: lastMessage === null ? null : lastMessage.senderId,
    lastMessageSenderDisplayName: lastMessage === null ? null : lastMessage.senderDisplayName,
    // D-121. Omitted, not `null`, when the newest message is not a system one.
    // QA-3: `lastMessageSystemPeople` travels with it, and only with it.
    ...(lastMessage?.system === undefined || lastMessage.system === null
      ? {}
      : { lastMessageSystem: lastMessage.system, lastMessageSystemPeople: lastMessage.systemPeople ?? [] }),
    unreadCount: entry.unreadCount,
    // FR-5.13. Omitted, not `false`, when nobody unread mentions the caller.
    ...(entry.hasUnreadMention === true ? { hasUnreadMention: true as const } : {}),
    // D-163. Omitted, not `false`, for a conversation the caller is in.
    ...(entry.left === true ? { left: true as const } : {}),

    // `null` for a group, and for the bare-`Conversation` form above: a
    // conversation that has just been created has no members written yet, so
    // there is no other person to name and no honest answer but nothing (T10).
    peerUserId: entry.directPeer?.userId ?? null,
    peerDisplayName: entry.directPeer?.displayName ?? null,
    peerAvatarUrl: entry.directPeer?.avatarUrl ?? null,

    // The caller's own pin and mute; omitted when off, like the system fields above.
    ...(entry.preferences?.pinnedAt ? { pinnedAt: entry.preferences.pinnedAt.toISOString() } : {}),
    ...(entry.preferences?.mutedAt ? { mutedAt: entry.preferences.mutedAt.toISOString() } : {}),
    ...(entry.preferences?.archivedAt ? { archivedAt: entry.preferences.archivedAt.toISOString() } : {}),
    ...(entry.preferences?.markedUnreadAt
      ? { markedUnreadAt: entry.preferences.markedUnreadAt.toISOString() }
      : {}),
  };
};

/**
 * Takes the pair, not a bare `Membership`: the name is a cross-schema read
 * (AGENTS rule 6) that the store resolves, and a signature that accepted a
 * membership on its own would need somewhere to invent `displayName` from
 * (T10). `null` travels as `null` — what to draw for a member identity has no
 * name for is the client's decision, and a placeholder here would make
 * "unknown" indistinguishable from a real name.
 */
export const toMemberDto = (
  { membership, displayName, avatarUrl }: NamedMembership,
  readHidden = false,
): MemberDto => ({
  userId: membership.userId,
  role: membership.role.value,
  joinedAtSeq: membership.joinedAtSeq,
  lastReadSeq: membership.lastReadSeq,
  lastDeliveredSeq: membership.lastDeliveredSeq,
  displayName,
  avatarUrl,
  // D-173: only ever sent as `true`, so a response for a conversation where everybody shares is unchanged.
  ...(readHidden ? { readHidden: true } : {}),
});

/**
 * Two lists, never one (T10). `items` is who is in the conversation now and is
 * the only thing a count may come from; `formerMembers` carries departed
 * members so that a message they sent still resolves to a name. See
 * `MemberPageDto`.
 */
export const toMemberPageDto = (members: ConversationMembers): MemberPageDto => ({
  items: members.members.map((entry) => toMemberDto(entry, members.readHidden?.has(entry.membership.userId))),
  formerMembers: members.formerMembers.map((entry) =>
    toMemberDto(entry, members.readHidden?.has(entry.membership.userId)),
  ),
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
  pollsByMessageId?: ReadonlyMap<string, PollDto>,
): MessagePageDto => {
  const oldest = messages[messages.length - 1];
  const nextBeforeSeq = messages.length === limit && oldest !== undefined ? oldest.seq : null;
  return {
    items: messages.map((message) =>
      toMessageDto(message, reactionsByMessageId?.get(message.id), pollsByMessageId?.get(message.id)),
    ),
    nextBeforeSeq,
  };
};

/** Re-exported: it lives in `adapters/translate/` so the socket poster may use it too. */
export { toMessageDto };

/** F2, D-176 — what the owner sees of their invite link. Field by field; the token is the use case's only for the creating call. */
export const toGroupInviteDto = (view: GroupInviteView): GroupInviteDto => ({
  createdAt: view.createdAt.toISOString(),
  expiresAt: view.expiresAt === null ? null : view.expiresAt.toISOString(),
  maxUses: view.maxUses,
  useCount: view.useCount,
  usable: view.usable,
});
