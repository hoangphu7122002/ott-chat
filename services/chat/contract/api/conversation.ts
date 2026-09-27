/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ConversationDto {
  readonly id: string;
  readonly kind: 'direct' | 'group';
  /** `null` for a direct conversation — it has no name (GLOSSARY.md "Direct conversation"). */
  readonly name: string | null;
  /** `null` for a direct conversation — it has no owner. */
  readonly ownerId: string | null;
  readonly createdAt: string;

  // Release #8, T6 — the conversation list's second line and its badge.
  //
  // All four below are computed PER CALLER, from the part of the conversation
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
   * How many messages the caller has not read: live messages with `seq` above
   * both their `lastReadSeq` (FR-3.7, FR-9.2) and their `joinedAtSeq`, **sent
   * by somebody else**. `0`, never `null` — "no unread" is a number, not an
   * absence.
   *
   * Your own messages never count, and that is a property of the count rather
   * than of the read mark: nothing advances a sender's `lastReadSeq` when they
   * send, and nothing should — release #5 took work off the send path to keep
   * FR-4.4 true, and a write there to fix a read would trade it back.
   *
   * A retracted message still counts. It keeps its `seq` and its place in
   * history with a marker (FR-5.6), so it is something the caller has not seen.
   */
  readonly unreadCount: number;

  // T10 — a direct conversation is "named by whoever the other person is"
  // (GLOSSARY "Direct conversation"). That is **per caller**, exactly like the
  // four fields above: the same row is "Bình" to An and "An" to Bình, so it can
  // never be a column on the conversation. Both are `null` for a group, which
  // has a `name` of its own.

  /**
   * The other member of a direct conversation — the one who is not the caller.
   *
   * Resolved without regard to whether that membership is soft-deleted: a
   * direct conversation is still with the person it was always with, even after
   * they leave, and a row that fell back to "Direct message" at that moment
   * would be the same defect this field exists to remove.
   */
  readonly directPeerUserId: string | null;

  /**
   * That person's name, from `identity.profiles` — the **title** of a direct
   * conversation, in the list and in the thread header. `null` for a group, and
   * `null` when no profile row exists for the peer; a client falls back to its
   * own wording only then, never by default.
   */
  readonly directPeerDisplayName: string | null;
}

/**
 * `POST /api/v1/conversations` — opens a direct conversation with `userId`,
 * or creates a named group with `memberIds`. FR-2.1, FR-2.2.
 */
export type CreateConversationRequest =
  | { readonly kind: 'direct'; readonly userId: string }
  | { readonly kind: 'group'; readonly name: string; readonly memberIds: readonly string[] };

/** `PATCH /api/v1/conversations/:id` — owner only (FR-2.6). */
export interface RenameGroupRequest {
  readonly name: string;
}

/** `POST /api/v1/conversations/:id/owner` — current owner only (FR-2.5). */
export interface TransferOwnershipRequest {
  readonly userId: string;
}
