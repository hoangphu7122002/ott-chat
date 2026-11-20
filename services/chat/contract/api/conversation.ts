import type { SystemEventDto, SystemPersonDto } from './system-event.js';

export type { SystemPersonDto } from './system-event.js';

/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ConversationDto {
  readonly id: string;
  readonly kind: 'direct' | 'group';
  /** `null` for a direct conversation — it has no name (GLOSSARY.md "Direct conversation"). */
  readonly name: string | null;
  /** FR-2.6. `null` when the group has none, and always for a direct conversation. */
  readonly avatarUrl: string | null;
  /** `null` for a direct conversation — it has no owner. */
  readonly ownerId: string | null;
  readonly createdAt: string;

  // Release #8, T6 — the conversation list's second line and its badge.
  //
  // All of these are computed PER CALLER, from the part of the conversation
  // that is theirs: a member never sees anything at or below their
  // `joinedAtSeq` (FR-2.3), so the preview and the count start above it. They
  // are not the denormalised `chat.conversations.last_message_*` columns, which
  // the insert trigger never revises — those keep pointing at a message that
  // has since been soft-deleted or retracted, and they know nothing about who
  // is asking.

  /** The newest message the caller may see, as an ISO timestamp — `null` when there is none. */
  readonly lastMessageAt: string | null;

  /**
   * One line for that message, already safe to render: at most 120 characters,
   * whitespace collapsed.
   *
   * **Never the body of a retracted message** — that is emptied at this
   * boundary for `MessageDto` (FR-5.6, FR-7.2) and must not come back through
   * here. A retracted message previews as `Message retracted`, which is the
   * wording `MessageBubble` already shows. A message that is not `text` has no
   * body by domain rule (FR-5.2 … FR-5.4), so it previews as what it is —
   * `Photo`, `Video`, `File` — rather than as an empty line.
   *
   * `null`, like `lastMessageAt`, when the caller can see no message at all.
   */
  readonly lastMessagePreview: string | null;

  /** Who sent it, so a client can prefix `You: ` on its own. `null` with no message. */
  readonly lastMessageSenderId: string | null;

  /**
   * That sender's name, from `identity.profiles`, resolved in the same
   * statement (T10). A group row that wants `Bình: đã gửi ảnh` has it without a
   * second request; a client that only wants `You: ` compares
   * `lastMessageSenderId` against the signed-in id and ignores this.
   *
   * `null` when there is no message, or when no profile row exists for the
   * sender. A soft-deleted profile still resolves — see `MemberDto.displayName`.
   */
  readonly lastMessageSenderDisplayName: string | null;

  /**
   * D-121 — present exactly when the newest message the caller may see is a
   * system message (a group change); `lastMessagePreview` is then `''`. The
   * server never renders the sentence, because the UI is bilingual: the
   * client formats this with its own strings and current names, and skips the
   * `<sender>:` / `You:` prefix for it.
   */
  readonly lastMessageSystem?: SystemEventDto;

  /**
   * QA-3, D-121 — present exactly when `lastMessageSystem` is: the **current**
   * display name of every user id that event names — the actor, and
   * `userId` / `userIds` — so the row can say "Olin removed Ari" rather than
   * "someone". Resolved from `identity.profiles` at read time, in the same
   * single list statement (FR-1.3: a rename shows everywhere; the event
   * itself never stores a name). A removed or departed user still resolves.
   *
   * An id with no profile row is **absent** from this list, not present with
   * an empty name: the client falls back to its "someone" wording for it.
   * Order is by id and carries no meaning.
   */
  readonly lastMessageSystemPeople?: readonly SystemPersonDto[];

  /**
   * FR-8.1 — how many messages from *others* the caller has not read yet: live,
   * un-retracted messages with `seq` above both their `lastReadSeq` (FR-3.7,
   * FR-9.2) and their `joinedAtSeq`. Per reader, so it is only on the list the
   * caller asked for; `0` wherever this is not a list read, and never `null` —
   * "no unread" is a number, not an absence. Exact the moment a message is
   * stored (D-41): it is read out of chat's own tables, not from a consumer.
   *
   * Your own messages never count, and that is a property of the count rather
   * than of the read mark: nothing advances a sender's `lastReadSeq` when they
   * send, and nothing should — release #5 took work off the send path to keep
   * FR-4.4 true, and a write there to fix a read would trade it back.
   *
   * A **retracted** message does not count. It still holds its `seq` and its
   * place in history behind a marker (FR-5.6), so the thread still shows it —
   * but a badge that sends you to look at something its sender withdrew is
   * noise, and the preview line says `Message retracted` either way.
   */
  readonly unreadCount: number;

  /**
   * FR-5.13 — present (and `true`) when an unread message mentions the caller:
   * live, un-retracted, above both `lastReadSeq` and `joinedAtSeq`. The list
   * draws an '@' beside the count. Derived at read time from the messages
   * themselves, so reading the conversation clears it with nothing to reset.
   * Omitted otherwise, like `pinnedAt`.
   */
  readonly hasUnreadMention?: true;

  /**
   * D-163, BUG-015 — present (and `true`) when the caller left this group or
   * was removed from it: the thread stays in their list, **read-only**, up to
   * the moment they left. No composer, `unreadCount` is `0`, nothing newer is
   * delivered, and `lastMessage*` is the last thing they could see. Omitted
   * for a conversation they are in, like `hasUnreadMention`.
   */
  readonly left?: true;

  // A direct conversation is "named by whoever the other person is" (GLOSSARY
  // "Direct conversation"). That is **per caller**, exactly like the fields
  // above: the same row is "Bình" to An and "An" to Bình, so it can never be a
  // column on the conversation. Both are `null` for a group, which has a
  // `name` of its own.

  /**
   * The other member of a direct conversation — the one who is not the caller
   * (UC-01), and what the list labels the row with.
   *
   * Resolved without regard to whether that membership is soft-deleted: a
   * direct conversation is still with the person it was always with, even after
   * they leave, and a row that fell back to "Direct message" at that moment
   * would be the same defect this field exists to remove.
   */
  readonly peerUserId: string | null;

  /**
   * That person's current name (FR-1.3), from `identity.profiles` — the
   * **title** of a direct conversation, in the list and in the thread header.
   * `null` for a group, and `null` when no profile row exists for the peer; a
   * client falls back to its own wording only then, never by default.
   */
  readonly peerDisplayName: string | null;
  /**
   * The other person's profile picture (FR-1.3, D-122), read from their
   * profile at list time like `peerDisplayName`. `null` for a group, when
   * they have none, or when it could not be read. Optional on the wire so a
   * response from before release #11 still parses.
   */
  readonly peerAvatarUrl?: string | null;

  /**
   * The caller's own pin of this conversation, as an ISO timestamp. Omitted when
   * not pinned. The list is already ordered by it (pinned first, newest pin
   * first), so a client renders in the order it receives and never sorts.
   */
  readonly pinnedAt?: string;
  /** The caller's own mute, as an ISO timestamp. Omitted when not muted. Read state is unaffected by it. */
  readonly mutedAt?: string;
  /**
   * FR-2.11 — the caller archived this conversation and nothing has been said
   * since (a new message clears it, D-171). ISO timestamp; omitted otherwise.
   * The list still contains it: a client draws it in an Archived section.
   */
  readonly archivedAt?: string;
  /** FR-2.11 — the caller marked it unread by hand; opening it clears this. ISO timestamp; omitted otherwise. */
  readonly markedUnreadAt?: string;
}

/**
 * `PUT /api/v1/conversations/:id/preferences` — the caller's own pin and mute
 * for this conversation. Absent means unchanged; at least one is required.
 * 204 on success; 409 when pinning would exceed the limit.
 */
export interface UpdateConversationPreferencesRequest {
  readonly pinned?: boolean | undefined;
  readonly muted?: boolean | undefined;
  /** FR-2.11 — also drops the pin; pinning an archived conversation unarchives it. */
  readonly archived?: boolean | undefined;
  /** FR-2.11 — the manual unread flag. */
  readonly markedUnread?: boolean | undefined;
}

/**
 * `DELETE /api/v1/conversations/:id` — delete the conversation from the
 * caller's own list (BUG-010). No body, 204. The other members are untouched
 * and a group member stays in the group. The caller's history is cleared; a
 * later message from anyone brings the conversation back, with only what was
 * said after the deletion.
 */

/**
 * `POST /api/v1/conversations` — opens a direct conversation with `userId`,
 * or creates a named group with `memberIds`. FR-2.1, FR-2.2.
 */
export type CreateConversationRequest =
  | { readonly kind: 'direct'; readonly userId: string }
  | { readonly kind: 'group'; readonly name: string; readonly memberIds: readonly string[] };

/**
 * `PATCH /api/v1/conversations/:id` — owner only (FR-2.6). Rename, change the
 * avatar, or both; at least one field. `avatarUrl: null` clears it.
 */
export interface UpdateGroupRequest {
  readonly name?: string | undefined;
  /**
   * FR-2.6. **Only `null`, to clear the group's avatar**; absent: unchanged. Any
   * string is refused with 400 (QA-2): a free-text URL let an owner point the
   * group at a third-party host every member's client would fetch, which is what
   * D-122 replaced. Setting an avatar is `avatarKey`'s job alone.
   */
  readonly avatarUrl?: null | undefined;
  /**
   * D-122. The `key` from `POST /conversations/:id/avatar/upload-url`, once
   * uploaded. The server checks the caller owns the group, the key is this
   * group's and the object exists, then stores its public URL as `avatarUrl`.
   * The only way to set an avatar. Never together with `avatarUrl`.
   */
  readonly avatarKey?: string | undefined;
}

/** `POST /api/v1/conversations/:id/owner` — current owner only (FR-2.5). */
export interface TransferOwnershipRequest {
  readonly userId: string;
}

/**
 * D-159. `POST /api/v1/conversations { kind: 'direct' }`, and a send or forward into a
 * direct conversation, are refused between people who are not friends: 403
 * `{ error: { code: 'FORBIDDEN', detail: { reason: 'NOT_FRIENDS' } } }`. History stays
 * readable; only new content is refused. A block is answered `BLOCKED` first
 * (identity's `BLOCKED_REASON`), so this never reveals who blocked whom.
 */
export const NOT_FRIENDS_REASON = 'NOT_FRIENDS';
