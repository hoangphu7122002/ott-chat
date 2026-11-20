import type { AppError, Result } from '@ott/kernel';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';
import type { MemberSince } from '@chat/domain/group-successor.js';
import type { AdminChangedEvent } from '@identity/contract/events/admin-changed.js';
import type { BlockChangedEvent } from '@identity/contract/events/block-changed.js';
import type { FriendshipChangedEvent } from '@identity/contract/events/friendship-changed.js';
import type { ProfileChangedEvent } from '@identity/contract/events/profile-changed.js';
import type { PollVoteRowDto } from '@chat/contract/api/poll.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { BannedTerm, MatchableTerm } from '@chat/domain/banned-term.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { ConversationPreferences } from '@chat/domain/conversation-preferences.js';
import type { GalleryKind } from '@chat/domain/gallery-kind.js';
import type { GroupInvite } from '@chat/domain/group-invite.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { GroupAvatar } from '@chat/domain/group-avatar.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Mention } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import type { PageMetadata } from '@chat/domain/link-preview.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type { RejectReason, ReviewEffect, ReviewVerdict } from '@chat/domain/moderation-review.js';
import type { SystemEvent } from '@chat/domain/system-event.js';

/**
 * Release #8, T6 — the newest message a **particular member** may see, as the
 * conversation list needs it.
 *
 * Not a `Message`: the list must never carry one. A retracted message's body
 * has no reason to leave the store at all (FR-5.6, FR-7.2), so `body` arrives
 * already empty for one and `retracted` is what says so — the adapter chooses
 * the wording, and there is nothing for it to leak.
 */
export interface LastMessageSummary {
  readonly senderId: string;
  /**
   * What identity calls that sender (T10) — resolved in the same statement, by
   * the same cross-schema read as everything else here (AGENTS rule 6).
   * `null` only when `identity.profiles` holds no row for the id; a
   * soft-deleted profile still resolves, with its name.
   */
  readonly senderDisplayName: string | null;
  readonly kind: MessageKind;
  /** `''` for a retracted message, and for anything that is not `text` (which carries media, never a body). */
  readonly body: string;
  readonly retracted: boolean;
  readonly createdAt: Date;
  /** D-121 — what happened, when the newest message is a system one; absent or `null` otherwise. */
  readonly system?: SystemEvent | null;
  /**
   * QA-3 — current names for every id `system` names (actor included), read
   * in the same statement. Absent or empty when `system` is.
   */
  readonly systemPeople?: readonly { readonly id: string; readonly displayName: string }[];
}

/**
 * T10 — the other member of a **direct** conversation, from the point of view
 * of whoever is asking.
 *
 * A direct conversation has no name; it "is named by whoever the other person
 * is" (GLOSSARY "Direct conversation"). That makes its title per caller in
 * exactly the way `lastMessage` and `unreadCount` already are — the same row is
 * one name to one member and the other name to the other — so it is resolved
 * where those are, in the one statement, and can never be a column.
 *
 * `displayName` is `null` when `identity.profiles` holds no row for the peer
 * (there is no foreign key to it, D-104). The peer is resolved whether or not
 * their membership was soft-deleted: a direct conversation is still with the
 * person it was always with after they leave.
 */
export interface DirectPeer {
  readonly userId: string;
  readonly displayName: string | null;
  /** Their profile picture's public URL (D-122), read with the name; `null` when they have none. */
  readonly avatarUrl: string | null;
}

/**
 * Release #8, T6 — one row of the conversation list (FR-4.1).
 *
 * The summary is per caller, not per conversation: `lastMessage` is the newest
 * message **above the caller's `joinedAtSeq`** (FR-2.3), and `unreadCount`
 * counts from their own `lastReadSeq` (FR-3.7), over messages somebody else
 * sent. Two members of one group get different answers, which is why this
 * cannot be a column on the conversation.
 *
 * The two disagree on purpose about the caller's own messages: the count leaves
 * them out — nothing moves a sender's read mark when they send — while the
 * preview keeps them, because the row must show the last thing anyone said.
 */
export interface ConversationListEntry {
  /** The caller's own pin/mute, from their membership row. Absent in fakes that do not care. */
  readonly preferences?: ConversationPreferences;
  readonly conversation: Conversation;
  /** `null` when the caller can see no live message in this conversation. */
  readonly lastMessage: LastMessageSummary | null;
  readonly unreadCount: number;
  /**
   * FR-5.13 — an unread message mentions the caller. Optional like
   * `preferences`: a fake that does not care need not spell out `false`.
   */
  readonly hasUnreadMention?: boolean;
  /**
   * D-163 — the caller left or was removed, and is reading the thread
   * read-only up to that moment: no unread, nothing newer, no composer.
   */
  readonly left?: boolean;
  /**
   * `null` for a group — which has a name of its own — and for a direct
   * conversation with no second member, which is what one looks like between
   * being created and its members being written (T10).
   */
  readonly directPeer: DirectPeer | null;
}

/** What a use case needs from wherever conversations are stored. */
export interface ConversationRepository {
  findById(id: string): Promise<Result<Conversation, AppError>>;

  /** `directKey` is `least(a,b):greatest(a,b)` — at most one row per pair, ever. */
  findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>>;

  createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>>;

  createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>>;

  renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>>;

  changeGroupAvatar(id: string, avatar: GroupAvatar): Promise<Result<void, AppError>>;

  transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>>;

  /**
   * Every conversation the given user currently belongs to (FR-2.2, FR-4.1),
   * each with the summary its list row needs, **newest activity first**
   * (`lastMessage` absent sorts last).
   *
   * Widened in release #8, T6, from `Conversation[]`. The ordering and the
   * summary belong here rather than above because both are one SQL statement's
   * work and N+1 queries any other way: an implementation reads the newest
   * visible message and the unread count for every conversation in the list at
   * once, never one call per row.
   */
  listForUser(userId: string): Promise<Result<ConversationListEntry[], AppError>>;

  /** Sets (or, with `null`, clears) the one message pinned in the thread. Shared by every member. */
  setPinnedMessage(id: string, messageId: string | null): Promise<Result<void, AppError>>;
}

/**
 * The caller's own pin and mute for a conversation — one membership row,
 * touched by nothing else. Its own port rather than methods on
 * `MembershipRepository`: membership is the authorisation input (D-49) and a
 * list preference has no business riding along with it.
 */
export interface ConversationPreferenceRepository {
  /**
   * `undefined` leaves a field alone; `null` clears it; a date sets it **only
   * where none is set**, so repeating a request keeps the original timestamp.
   * Only touches a live membership.
   */
  set(
    conversationId: string,
    userId: string,
    change: {
      readonly pinnedAt?: Date | null;
      readonly mutedAt?: Date | null;
      /**
       * FR-2.11 — a date archives (idempotent, like a pin; the repository
       * records the head in the same statement), `null` unarchives.
       */
      readonly archivedAt?: Date | null;
      /** FR-2.11 — a manual unread flag; `null` clears. Opening the thread clears it too (`ReadStateRepository.markRead`). */
      readonly markedUnreadAt?: Date | null;
    },
  ): Promise<Result<void, AppError>>;

  /** How many conversations, other than `exceptConversationId`, this user has pinned right now. */
  countPinned(userId: string, exceptConversationId: string): Promise<Result<number, AppError>>;

  /**
   * BUG-010 — delete the conversation **from this member's own list**: hide it,
   * and clear their history up to the conversation's head *as the database sees
   * it in this same statement* (never a head the caller read earlier, which a
   * message in flight would race). Also unpins it, and moves their read mark to
   * the head so nothing cleared is left counting as unread.
   *
   * Idempotent, and deleting again clears what arrived since. The membership
   * stays live — the member is still in the group and still receives it — so
   * this is not `MembershipRepository.remove`. Only touches a live membership.
   * The conversation reappears in the list as soon as a message newer than the
   * clear exists; nothing on the send path writes for that.
   */
  hide(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>>;

  /**
   * Shows a hidden conversation in the member's list again **without** bringing
   * back what they cleared. For "open a direct conversation": the person asked
   * for this thread, so it must be in their list even before anyone speaks.
   */
  unhide(conversationId: string, userId: string): Promise<Result<void, AppError>>;
}

/**
 * A membership with the display name identity has for that user (T10).
 *
 * A pair, not a field on `Membership`: `Membership` is the **authorisation
 * input** (D-49), and what a user is called has no business being carried by
 * the value a permission check reads. The name is presentation, resolved by a
 * cross-schema read (AGENTS rule 6), and this is the seam that keeps the two
 * apart.
 *
 * `displayName` is `null` only when `identity.profiles` holds no row for the
 * id at all. A soft-deleted profile still resolves, with its name — that is
 * what the soft delete is for.
 */
export interface NamedMembership {
  readonly membership: Membership;
  readonly displayName: string | null;
  /** Their profile picture's public URL (D-122), read with the name; `null` when they have none. */
  readonly avatarUrl: string | null;
  /** D-173 — their `show_read_receipts`, read with the name. Absent means shared (the default). */
  readonly showReadReceipts?: boolean;
}

/**
 * What a use case needs from wherever membership is stored. Chat owns this
 * table itself rather than learning about it from an event (D-49):
 * authorisation must never read eventually-consistent data.
 */
export interface MembershipRepository {
  /** **Live memberships only** — the authorisation read for everything that writes or delivers. */
  find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>>;

  /**
   * D-163 — the membership **whether or not it is live**: a person who left or
   * was removed comes back with `deletedAt` and `leftAtSeq` set. Only for the
   * read-only paths (history, gallery, search, media, hiding the thread) — never
   * for anything that sends or delivers, which stay on `find`.
   */
  findIncludingFormer(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>>;

  /**
   * **Live memberships only** — who should still receive what happens here.
   * This is the fan-out list (`relay-typing.ts`) and the group-size cap counts
   * over it, so a removed member must not be in it (FR-2.4).
   */
  listMembers(conversationId: string): Promise<Result<Membership[], AppError>>;

  /**
   * Everyone who has **ever** been in this conversation, live and removed,
   * each with the name `identity.profiles` has for them (T10).
   *
   * A second method rather than a flag on `listMembers`, because the two answer
   * different questions and `list-members.ts` already says so: "who should
   * still receive this" and "whose name does the UI need" have been the same
   * question only because nothing had needed them to differ. They differ now —
   * leaving is a soft delete and the messages a member sent stay (GLOSSARY
   * "Member"), so a thread that resolved names from live members alone would
   * drop a departed sender's name off their messages. Fan-out keeps the narrow
   * list; the caller of this one splits the two apart itself.
   */
  listMembersWithNames(conversationId: string): Promise<Result<NamedMembership[], AppError>>;

  /**
   * Adding someone who is not live. A person never in the group gets
   * `joinedAtSeq` as their floor (`0` = the head, resolved by the store). A
   * former member is **revived with their original floor** (D-163): they see
   * everything they could before, and what was said while they were away. Their
   * read and delivered marks move to the head, so the gap is not "unread".
   */
  add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>>;

  /**
   * A soft delete (FR-2.4, FR-2.5) — takes effect immediately, no replication
   * lag. D-163: seals `leftAtSeq` to the conversation head **in the same
   * statement**, and unpins the thread.
   */
  remove(
    conversationId: string,
    userId: string,
    now: Date,
    /** D-176 — set when the owner removes someone, absent when a member leaves; an invite link refuses the former. */
    removedBy?: string,
  ): Promise<Result<void, AppError>>;
}

/** What a use case needs from wherever messages are stored. */
export interface MessageRepository {
  /**
   * `send` is idempotent on `(conversationId, clientMsgId)`: a resend
   * returns the existing message with its original `seq`, rather than
   * creating a second one or failing (FR-3.8). The unique index already
   * exists in the schema.
   */
  send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
  ): Promise<Result<Message, AppError>>;

  /**
   * D-121 — write a `kind: 'system'` message saying what happened to a group.
   * It draws a `seq` from the same counter as every message, which is what
   * carries it through history, `/sync` and fan-out with nothing new. Its
   * `senderId` is `event.actorId`, its body is empty, and its `clientMsgId`
   * is fresh: a group change is never a client's retry.
   *
   * Only ever called inside `TransactionRunner.run`, with the change it
   * describes, so the two commit together or not at all.
   */
  appendSystem(conversationId: string, event: SystemEvent, now: Date): Promise<Result<Message, AppError>>;

  /**
   * The message this conversation already holds under `clientMsgId`, or `null`.
   * A `call_ended` line is written with its `callId` as `clientMsgId` (D-153),
   * so this is how the call log knows it has already been written once.
   */
  findByClientMsgId(conversationId: string, clientMsgId: string): Promise<Result<Message | null, AppError>>;

  /**
   * `historyBefore` reads backwards from a cursor: the page of messages with
   * `seq < beforeSeq` (or the newest page, when `beforeSeq` is `null`),
   * ordered newest first, at most `limit` items — never an offset (FR-3.2,
   * NFR-2). Never returns a message with `seq` **at or below** `joinedAtSeq` —
   * strictly greater, which is what the adapter does and what the fake did
   * not until #56. A member does not see what was said before they joined
   * (FR-2.3), and `joinedAtSeq` is the head at the moment they did.
   *
   * D-163: `ceilingSeq`, when set, is the last seq returned (inclusive) — a
   * former member reads up to the moment they left. `null`/omitted: no ceiling.
   */
  historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
    ceilingSeq?: number | null,
  ): Promise<Result<Message[], AppError>>;

  /**
   * Release #18 (FR-10.3) — list live non-empty text messages in a closed seq range [fromSeq, toSeq],
   * strictly greater than joinedAtSeq, ordered ascending by seq, up to limit.
   * Filters out deleted_at IS NOT NULL, retracted_at IS NOT NULL, non-text kinds, and whitespace-only bodies.
   */
  listInRange(
    conversationId: string,
    fromSeq: number,
    toSeq: number,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>>;

  /** One message by id, or `NotFound`. Used by retraction, which must know who sent it before deciding who may withdraw it. */
  findById(messageId: string): Promise<Result<Message, AppError>>;

  /**
   * FR-5.6 / FR-7.2. Sets `retracted_at`, and never deletes: the row keeps its
   * `seq` and its place in history.
   *
   * **Idempotent.** Retracting an already-retracted message succeeds and
   * leaves the first retraction's `retractedBy` and reason in place. Moderation
   * delivers at least once (SQS), so the second delivery of the same event must
   * not be an error — and the first retraction is the true one: a later call
   * overwriting the reason would rewrite why a message was withdrawn.
   */
  retract(
    messageId: string,
    retractedBy: string | null,
    reason: string | null,
    now: Date,
  ): Promise<Result<Message, AppError>>;

  /**
   * D-152 — brings back a message **moderation** retracted: clears
   * `retracted_at`, `retracted_by` and `retracted_reason`. The row keeps its
   * `seq`; `changed_seq` moves (the trigger sees `retracted_at` change), which
   * is what carries the restored message to a client through `/sync`.
   *
   * Touches only a moderation retraction (`retracted_by` null with a reason): a
   * sender's own retraction (FR-5.6) is theirs and is never undone from here.
   * **Idempotent** like `retract`: a row that does not qualify is answered as it
   * now stands.
   */
  restore(messageId: string): Promise<Result<Message, AppError>>;

  /**
   * FR-5.12 — replace the text (and mentions) of a message and stamp
   * `editedAt`. The row keeps its `seq`; `changed_seq` moves, which is what
   * carries the new text to an offline client through `/sync` (FR-9.3).
   *
   * Only ever touches a live, un-retracted row: an edit racing a retraction
   * must lose, never resurrect the words (the WHERE is what decides it, not
   * the use case's earlier read). Whether the caller may edit, and whether the
   * window is open, are the use case's rules and are **not** checked here.
   * When no row qualifies it answers the row as it now stands, like `retract`.
   *
   * `mentions` replaces whatever was there; an empty list clears them.
   */
  edit(
    messageId: string,
    body: string,
    mentions: readonly Mention[],
    now: Date,
  ): Promise<Result<Message, AppError>>;

  /**
   * Release #6, R6 T6 — is `key` carried by a **live** (not soft-deleted)
   * message in `conversationId`? The single fact `getMediaViewUrl` (media.ts)
   * must establish before signing anything: `requireMember` there proves only
   * that the caller belongs to *some* conversation, never that the key
   * belongs to *this one* — this is the other half.
   *
   * Answers `false`, never `NotFound`, for a key nothing in this conversation
   * carries — including a key that does not exist anywhere. The caller must
   * not be able to tell those two apart from this result alone; conflating
   * them here is what makes the handler's response conflate them too.
   */
  mediaBelongsToConversation(
    conversationId: string,
    key: string,
    joinedAtSeq: number,
    /** D-163 — a former member's ceiling (inclusive); omitted for a member. */
    ceilingSeq?: number | null,
  ): Promise<Result<boolean, AppError>>;
}

/**
 * A group's invite link (F2, FR-2.12, D-176). **The token is a secret and the
 * store never holds it**: every method that takes one hashes it (SHA-256) before
 * it reaches a query, and none returns one. The owner sees the token once, when
 * it is made — `replaceActive` is the only method that is handed it, to hash and
 * to give back nothing.
 *
 * At most one live (not revoked, not deleted) invite per group — the store's
 * partial unique index. Every read filters `deleted_at`.
 */
export interface GroupInviteRepository {
  /**
   * Retires the group's live invite, if any, and stores a new one made from
   * `token`; both in the caller's transaction. CONFLICT when a concurrent call
   * made one first (the index): the caller may simply try again.
   */
  replaceActive(
    invite: Omit<GroupInvite, 'useCount' | 'revokedAt'>,
    token: string,
    now: Date,
  ): Promise<Result<GroupInvite, AppError>>;

  /** The group's live invite — **in any state but revoked**: it may be expired or used up, and the owner should see that. `null` when there is none. */
  findLiveForGroup(conversationId: string): Promise<Result<GroupInvite | null, AppError>>;

  /** Revokes the group's live invite. `true` when there was one; revoking twice is not an error. Existing members stay. */
  revokeForGroup(conversationId: string, now: Date): Promise<Result<boolean, AppError>>;

  /**
   * The invite for `token` **and its row locked until the transaction ends**
   * (`for update`), whatever its state — the caller decides what each state
   * means. Locking is what serialises two people (or one person's two taps)
   * joining at once, so the count and the membership cannot disagree.
   * `null` when no row has this token's hash.
   */
  lockByToken(token: string): Promise<Result<GroupInvite | null, AppError>>;

  /**
   * Counts one join: `use_count + 1`, **in one conditional statement** — only
   * while the invite is not revoked, not expired at `now`, and under its
   * `max_uses`. `false` when the condition failed, in which case nothing changed.
   * The guard lives in the SQL, not in a read-then-write, so it holds even
   * without the row lock.
   */
  consume(inviteId: string, now: Date): Promise<Result<boolean, AppError>>;
}

/** The stores a group change writes through, all bound to one transaction. */
export interface GroupStores {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  /**
   * The block check, bound to the **same transaction** (D-153). A use case that
   * checks blocks inside `TransactionRunner.run` must read through this, not
   * through a checker built on the pool: the pool is `max: 1` (one connection
   * per Lambda container), the transaction holds it, and a query on the pool
   * from inside the transaction waits for a connection that never comes back.
   * Optional so a fake runner need not supply one; absent, the use case falls
   * back to the checker it was given.
   */
  readonly blocks?: BlockChecker;
  /** D-176 — invite links. Optional so a fake runner need not supply one; absent, the invite use cases answer INTERNAL. */
  readonly invites?: GroupInviteRepository;
}

/**
 * D-121 — one unit of work. `run` hands `work` stores bound to a single
 * transaction: everything written through them commits together when `work`
 * returns `ok`, and **none of it** does when `work` returns an error or
 * throws. That is what makes "the group changed" and "the group's history
 * says so" one fact rather than two that can disagree.
 *
 * A port rather than a `db.transaction` in each use case, because the rule
 * "a change and its system message are atomic" is the use case's, and the
 * use case must not know it is Postgres that keeps it.
 */
export interface TransactionRunner {
  run<T>(work: (stores: GroupStores) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>>;
}

/**
 * What chat-ws's `$connect`/`$disconnect` lifecycle needs from wherever open
 * WebSocket connections are kept (GLOSSARY.md "Connection"). No vendor
 * vocabulary: the port says "connection", never "item", "table" or
 * "partition key" — a use case must not be able to tell what stores this.
 *
 * Trimmed to registration only (release #5, T7): `listForUsers` and posting
 * to a connection are fan-out concerns, moved to `services/realtime` along
 * with `announceMessage` — chat-ws keeps owning the connection's lifecycle,
 * `realtime` reads the same table with its own adapter (D-06 territory,
 * applied to a shared DynamoDB table rather than a Postgres schema).
 */
export interface ConnectionRepository {
  /** Records that `userId` now holds `connectionId`, opened at `now`. */
  register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>>;

  /**
   * **Idempotent**: succeeds when the connection is already gone. API
   * Gateway does not promise to deliver `$disconnect` — it can arrive
   * twice, or never — so a caller must be able to call this any number of
   * times without it ever being an error.
   */
  forget(connectionId: string): Promise<Result<void, AppError>>;

  /**
   * Release #7, T5 — presence by pull (D-10, FR-3.4). Moves `lastHeartbeat`
   * forward for an already-registered connection; called every time the
   * client's 60-second heartbeat arrives over the socket's `$default` route.
   *
   * **Idempotent, same reasoning as `forget`**: a connection that closed
   * between the client's timer firing and the frame arriving is not an
   * error — there is nothing left to move forward.
   */
  recordHeartbeat(connectionId: string, now: Date): Promise<Result<void, AppError>>;

  /**
   * The most recent heartbeat across any connection open for `userId`, or
   * `null` if none is open. A user can hold more than one connection (a
   * phone and a laptop tab); "online" is the newest of them, not any one
   * connection's alone. Hands back a fact, not a verdict — `read-presence.ts`
   * is what compares this against the 2-minute window FR-3.4 asks for.
   */
  lastHeartbeatFor(userId: string): Promise<Result<Date | null, AppError>>;

  /**
   * Release #7, T6 — the connection ids these users currently hold, for
   * relaying a typing frame (FR-3.5, D-11).
   *
   * Ids only, never a `Connection`: chat-ws needs somewhere to post and
   * nothing else, and a domain type here would be a second copy of the one
   * `services/realtime` owns (R5 T7 drew that line). Fan-out for *messages*
   * stays there; typing cannot, because D-11 forbids it the bus and the bus
   * is the only way into realtime.
   */
  listConnectionIdsFor(userIds: readonly string[]): Promise<Result<string[], AppError>>;

  /**
   * Release #7, T6 — who holds this connection, or `null` if it is gone.
   *
   * This is what makes a typing frame trustworthy: the identity comes from
   * what `$connect` registered after verifying a token, never from the frame
   * the client just sent. It is also why `TypingIntentFrame` carries no
   * `userId` — a field the server must ignore is worse than one that is not
   * there.
   */
  ownerOf(connectionId: string): Promise<Result<string | null, AppError>>;

  /**
   * Release #7, T6 — D-11's "max 1 event per 3 s", enforced where it cannot
   * be bypassed.
   *
   * Answers **`false` when the caller is still inside the window** and the
   * frame must be dropped, `true` when it may be relayed. A rate limit only
   * the client applies is not a rate limit: typing is the one signal here
   * that can inflate the API Gateway bill on its own, and the client is the
   * part an attacker controls.
   *
   * The mark lives on the connection item, so the check and the write are one
   * conditional update — no second store, and no read-then-write to race.
   */
  tryRecordTyping(connectionId: string, now: Date, minIntervalMs: number): Promise<Result<boolean, AppError>>;

  /**
   * FR-3.10, D-181 — every user with at least one connection whose heartbeat is **at or after**
   * `since`, each once. Read for **everyone at once**: the friends-online pull intersects it
   * with the caller's friend list instead of asking after each friend (that would be N reads per
   * request). `since` is the 2-minute window of FR-3.4, so this agrees with `lastHeartbeatFor`
   * about who is online; a row the table's TTL sweep has not removed yet is excluded by its
   * stale heartbeat, never handed back.
   */
  listOnlineUserIds(since: Date): Promise<Result<string[], AppError>>;

  /**
   * FR-3.10, D-181 — the connections `userId` holds whose heartbeat is at or after `since`.
   * What decides "first connection" and "last connection": a connection whose app was killed
   * and whose `$disconnect` has not fired yet is not live, so it neither suppresses the
   * "online" of a fresh one nor keeps a person "online" after the real one closed.
   */
  listLiveConnectionIds(userId: string, since: Date): Promise<Result<string[], AppError>>;
}

/**
 * Release #7, T6 — push one frame down one open socket.
 *
 * chat had this in release #4 and lost it in R5 T7, when message fan-out moved
 * to `services/realtime`. It is back for typing alone, and the reason is D-11
 * rather than a change of mind: typing must **never go on the bus**, and the
 * bus is the only way to reach realtime. The relay has to happen where the
 * frame arrives.
 *
 * **Best-effort.** A closed connection answers `410 Gone`, which is normal — a
 * client that vanished told nobody. The caller drops it and carries on;
 * nothing upstream may fail because a socket was not there.
 */
export interface ConnectionPoster {
  post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>>;
}

/**
 * What a use case needs to put one event on the bus (release #5, T0). Chat
 * does not know who cares that a message was sent or reacted to — that is
 * the coupling this port exists to remove: a use case publishes, and adding
 * a fourth consumer later is a queue and a subscription, never an edit here.
 *
 * **Best-effort, same contract as `ConnectionPoster.post` above, for the
 * same reason.** By the time a use case reaches this call, the fact being
 * published is already committed — a message is in the store, a reaction is
 * in the table. Publishing must never fail *that*: a caller must not let a
 * `publish` failure reach its own `Result`, the same way `sendMessage`
 * awaits `announceMessage` but never propagates what it returns. An event
 * that was never published is a notification nobody got — recoverable. Data
 * already lost by refusing to return `ok` for a write that already
 * succeeded is not.
 *
 * Nothing implements this yet — T1 wires an SNS adapter into the send path.
 */
/**
 * Adds to an event, from chat's own tables, what its consumers need so that
 * none of them reads those tables (D-129): the message as the API shows it,
 * the current `memberIds`, a message's `reactions`. The publisher adapter
 * calls it; no use case does — they publish the thin event.
 */
export type EventEnricher = (event: ChatEvent) => Promise<Result<ChatEvent, AppError>>;

export interface EventPublisher {
  publish(event: ChatEvent): Promise<Result<void, AppError>>;
}

/**
 * D-145 — asks the outbox relay to run now. A change to a conversation is
 * written to `chat.outbox` by a trigger, in the same transaction as the change
 * (D-130); the relay publishes it. The relay is polled only hourly (a minute
 * poll kept chat's database awake round the clock), so a use case that has just
 * committed such a change wakes it instead of leaving the event to wait.
 *
 * **Best-effort, and never throws.** Call it only after the change has
 * committed — the relay reads what is committed. A wake that fails or is
 * skipped costs lateness, not loss: the row is still in the outbox and the
 * hourly poll publishes it. Implementations must therefore swallow their own
 * failures, and a caller must never let a wake reach its own `Result`.
 * Waking twice is harmless: the relay is idempotent and its runs split the
 * backlog (`for update skip locked`).
 */
export interface OutboxRelayTrigger {
  wake(): Promise<void>;
}

/**
 * Release #6 — turns an object key into a URL a browser may use, in both
 * directions. Named for what a use case needs, not for what implements it: this
 * is S3 and CloudFront today and the port says neither.
 *
 * Bytes never pass through the application. `uploadUrl` returns a presigned POST
 * the browser sends directly to storage (NFR-8: 5 minutes), and `viewUrl`
 * returns a signed URL valid 1–2 hours, long enough for a browser to seek
 * through a video with range requests across a whole viewing session (D-50).
 */
export interface MediaUrlSigner {
  uploadUrl(
    callerId: string,
    contentType: string,
    maxBytes: number,
    filename?: string,
  ): Promise<Result<{ url: string; fields: Record<string, string>; key: string }, AppError>>;

  viewUrl(key: string): Promise<Result<string, AppError>>;

  /**
   * FR-5.9, D-53 — confirm the object exists and its key belongs to the caller
   * before a message is allowed to reference it. Without this a client can point
   * at a key that does not exist, or at someone else's.
   */
  verify(
    callerId: string,
    key: string,
  ): Promise<Result<{ contentType: string; sizeBytes: number }, AppError>>;
}

/**
 * Release #7 — reactions (FR-5.5).
 *
 * `set` is an upsert because `(message_id, user_id)` is the primary key: one
 * reaction per person per message, so a second tap replaces the first rather
 * than adding a row. The schema already carries that rule (D-105 kept the key
 * for exactly this), so the repository must not re-implement it with a read
 * followed by a write.
 */
export interface ReactionRepository {
  set(messageId: string, userId: string, code: string, now: Date): Promise<Result<void, AppError>>;
  remove(messageId: string, userId: string): Promise<Result<void, AppError>>;

  /** Aggregated per message, with the caller's own marked — what a client needs to render. */
  summarise(
    messageIds: readonly string[],
    callerId: string,
  ): Promise<Result<Map<string, { code: string; count: number; mine: boolean }[]>, AppError>>;
}

/**
 * FR-5.17, D-179 — polls: the votes on a poll message and closing it. The poll's
 * *definition* is part of the message (`Message.poll`, written by
 * `MessageRepository.send`), so it is not here.
 */
export interface PollRepository {
  /**
   * Make `optionIds` the voter's **whole** choice on the poll: rows for options not
   * in the list are withdrawn, rows for the others are added (or revived), in one
   * transaction that holds the poll's row lock, so two devices of one voter, or a
   * vote racing a close, cannot interleave. `optionIds` has already been checked
   * against the poll by `voteForOptions`; **single choice is enforced there, not
   * here**, so this method writes whatever it is given. Re-checks, under the lock,
   * that the poll is still open at `now` and answers CONFLICT if it is not.
   * Idempotent: the same call twice leaves the same rows. `[]` withdraws the vote.
   * A unique violation (a concurrent insert of the same row) is a CONFLICT the
   * caller may retry, never an INTERNAL error.
   */
  setVotes(
    messageId: string,
    voterId: string,
    optionIds: readonly string[],
    now: Date,
  ): Promise<Result<void, AppError>>;

  /** Every live vote on each message asked about, in one query. A message with none is absent from the map. */
  votesFor(messageIds: readonly string[]): Promise<Result<Map<string, PollVoteRowDto[]>, AppError>>;

  /** Close the poll by hand. Idempotent: closing a closed poll keeps the first close time and answers ok. */
  close(messageId: string, now: Date): Promise<Result<void, AppError>>;
}

/**
 * Release #7 — delivery and read position (FR-3.7, FR-9.2).
 *
 * **Monotonic.** Both methods move a high-water mark forward and must never move
 * it back: a replayed or out-of-order request is expected, and enforcing that
 * server-side is cheaper than trusting a client to be ordered.
 *
 * The state lives on the membership, not the device, which is what makes FR-9.2
 * free — reading on a phone clears the badge on a desktop with nothing extra.
 */
/**
 * FR-9.3, D-19 — the delta a device asks for after being offline: messages
 * new *or changed* after `since` (`greatest(seq, changed_seq) > since`)
 * across every conversation `userId` is currently a member of, never at or below that member's `joinedAtSeq`, oldest first, at most
 * `limit`. Authorisation is the membership join inside the query itself, read
 * from chat's own table (D-49, AGENTS rule 12).
 */
export interface SyncReader {
  messagesSince(userId: string, since: number, limit: number): Promise<Result<SyncEntry[], AppError>>;
}

/**
 * A message in a delta, and the cursor value that put it there: its `seq` if
 * it is new, or the later `changed_seq` if it changed since (a retraction, a
 * reaction). Ordered by `syncSeq`.
 */
export interface SyncEntry {
  readonly message: Message;
  readonly syncSeq: number;
}

/**
 * D-123 — looking back through one conversation: its shared media by kind, or
 * the messages whose body matches every search term.
 *
 * Both read like `MessageRepository.historyBefore`: newest first, `seq`
 * strictly below `beforeSeq` (all of them, when `null`) and strictly above
 * `joinedAtSeq` (FR-3.2, FR-4.3), at most `limit`. Both exclude soft-deleted
 * **and retracted** messages (FR-5.6): a retracted photo is not in the
 * gallery, and a retracted message's body — which the row still holds — never
 * matches. Authorisation is the caller's job; this only reads.
 *
 * `searchBefore` is accent- and case-insensitive, and each term matches a word
 * that *starts with* it: "tran" finds "Trần", "ngu" finds "Nguyễn". An empty
 * `terms` matches nothing.
 */
export interface ConversationBrowser {
  mediaBefore(
    conversationId: string,
    kind: GalleryKind,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
    /** D-163 — a former member's ceiling (inclusive); omitted for a member. */
    ceilingSeq?: number | null,
  ): Promise<Result<Message[], AppError>>;

  searchBefore(
    conversationId: string,
    terms: readonly string[],
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
    ceilingSeq?: number | null,
  ): Promise<Result<Message[], AppError>>;
}

export interface ReadStateRepository {
  /**
   * Monotonic: never moves the mark back. `advanced` says whether this call
   * moved it — `false` for a replay or a lower `seq` — so a caller can announce
   * a real change without reading the mark first (FR-3.7, `ReadAdvanced`).
   *
   * **Also lifts the delivery mark to at least `seq`, in the same statement**
   * (D-165): a message cannot be read without having been stored on a device,
   * so `last_delivered_seq >= last_read_seq` holds for every member without the
   * caller making a second call.
   */
  markRead(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>>;
  /**
   * Monotonic, and `advanced` has the same meaning as for `markRead` (FR-3.7,
   * D-165, `DeliveredAdvanced`). Never touches the read mark.
   */
  markDelivered(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>>;
}

/**
 * The synchronous half of moderation, run by `sendMessage` **before** the
 * message is stored (D-116, tier 1).
 *
 * A port, not an import, for the reason release #5 exists: `chat` must not
 * know that a thing called "moderation" is what decides this. It knows it has
 * a content policy; who supplies one is an entrypoint's business.
 *
 * **Synchronous and total.** No `Promise`, no `Result`. That is the whole
 * reason this may sit on the write path of every message ever sent: an
 * implementation that could be slow, or could fail, would put FR-4.4 back at
 * risk — and the asynchronous consumer already exists for anything expensive.
 * If an implementation ever needs I/O, it does not belong here; it belongs on
 * the bus with the rest of moderation.
 *
 * Optional at every seam. Absent means no synchronous check, which is
 * `make dev`'s behaviour and every environment's behaviour before this
 * existed — the asynchronous tier still catches what it always did.
 */
export interface ContentPolicy {
  /** The matched rule, quoted back to the sender, or `null` when the text is acceptable. */
  check(text: string): string | null;
}

/**
 * D-120: whether either of two users has blocked the other, read from
 * `identity.blocks` at the moment of asking (D-06 read) — never a copy, so a
 * block holds on the very next send. Symmetric: the answer is the same
 * whichever way round the ids are given.
 */
export interface BlockChecker {
  blockedBetween(a: string, b: string): Promise<Result<boolean, AppError>>;
}

/**
 * FR-3.9, D-173 — whether people share their last seen / online, read from chat's
 * copy of `identity.profiles` (`chat.users`, fed by ProfileChanged). A person chat
 * has no row for shares (the default), so a user whose event has not arrived
 * behaves as before the toggle existed.
 */
export interface PresencePrivacyReader {
  /** The subset of `userIds` that hide their presence. */
  hidingPresence(userIds: readonly string[]): Promise<Result<ReadonlySet<string>, AppError>>;
}

/**
 * D-159 — are two people friends? Read from chat's own copy of
 * `identity.friend_requests` (`chat.friendships`, D-129): a live row between
 * them with status `accepted`. Symmetric, like `BlockChecker`.
 */
export interface FriendshipChecker {
  friendsBetween(a: string, b: string): Promise<Result<boolean, AppError>>;
}

/**
 * FR-3.10, D-181 — the friends whose online state `userId` may see and who may see
 * `userId`'s: accepted friends (`chat.friendships`), minus any block either way
 * (`chat.blocks`), minus anyone hiding last seen / online and everyone if `userId`
 * hides theirs (`chat.users`, D-173). Chat's own copies, read at the moment of asking
 * (AGENTS rule 12), never another service's tables. The rules are
 * `domain/friend-presence.ts`; an adapter only reads the facts for them.
 *
 * The one reader behind both the pull (`GET /presence/friends`: whom may the caller see)
 * and the push (`PresenceChanged`: whom may be told about the subject).
 */
export interface FriendPresenceReader {
  eligibleFriendsOf(userId: string): Promise<Result<string[], AppError>>;
}

/**
 * The profile's "groups in common" row (release #11 B3): the ids of live
 * **group** conversations both users are current members of. Never a direct
 * one. Ids only: the list row itself (summary, unread) is `listForUser`'s.
 */
export interface CommonGroupsReader {
  groupIdsInCommon(userId: string, otherUserId: string): Promise<Result<ReadonlySet<string>, AppError>>;
}

/**
 * Where group pictures are stored (D-122). The bytes never pass through this
 * service (AGENTS rule 10): it presigns an upload the browser sends straight
 * to storage, and looks the object up before trusting its key (D-53).
 *
 * - `presignUpload` pins `contentType` and caps the size at `maxBytes`.
 * - `head` answers `null` when no object exists under `key`, never an error.
 * - `publicUrl` is pure: the URL anyone may load `key` from.
 */
export interface AvatarStorage {
  presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<{ url: string; fields: Record<string, string> }, AppError>>;
  head(key: string): Promise<Result<{ contentType: string; sizeBytes: number } | null, AppError>>;
  publicUrl(key: string): string;
}

/**
 * D-152 — one row of the moderation review trail (FR-7.3): who decided what
 * about which message, and what the retraction looked like at that moment, so
 * the log can still show a message the decision restored. Append-only; the
 * latest row per message is its state. Chat's own audit, in the shape of
 * `identity.admin_audit` (actor, action, target, reason): chat has its own
 * database (D-129) and writes nothing of identity's.
 */
export interface ModerationReview {
  readonly id: string;
  readonly messageId: string;
  /** The admin (identity.profiles.id; no FK, D-104). */
  readonly reviewerId: string;
  readonly verdict: ReviewVerdict;
  /** Whether the message is back in its conversation after this verdict. */
  readonly restored: boolean;
  /** The moderation retraction under review — kept because a restore clears the message's own copy. */
  readonly retractedAt: string;
  readonly retractedReason: string;
  readonly decidedAt: Date;
}

/** What the log shows of a review. */
export interface ModerationReviewSummary {
  readonly decision: 'approved' | 'rejected';
  readonly reason: RejectReason | null;
  readonly reviewerId: string;
  readonly decidedAt: string;
  readonly restored: boolean;
}

export interface ModerationReviewRepository {
  /** The newest review of a message, or null. A `pending` verdict is a review like the others. */
  latest(messageId: string): Promise<Result<ModerationReview | null, AppError>>;

  /**
   * Appends `review` and carries out `effect` on the message **in one
   * transaction**: a message is never restored without the row saying who
   * restored it, and never recorded as restored while it is still hidden.
   * `restore` clears the moderation retraction; `retract` puts it back from the
   * review's own snapshot (an earlier restore is being reversed). The message
   * row keeps its `seq`; `changed_seq` moves with the trigger, so clients
   * converge through `/sync`. No event is published for a review's effect, even
   * though a retraction itself now publishes `MessageRetracted` (D-157): this
   * is a reversal, not a retraction, and a live client sees it on its next load.
   */
  record(review: ModerationReview, effect: ReviewEffect, now: Date): Promise<Result<void, AppError>>;
}

/**
 * D-126 — the moderation log: messages moderation retracted (FR-7.2), i.e.
 * `retracted_by IS NULL` with a reason, newest retraction first. A sender's own
 * retraction (FR-5.6) is never listed. `body` is the original text, which the
 * row keeps after a retraction. `retractedAt` is kept as the database's own
 * timestamp string so a keyset cursor loses no microseconds.
 */
export interface ModerationLogEntry {
  readonly messageId: string;
  readonly conversationId: string;
  /** The group's name, or null for a direct conversation. */
  readonly conversationName: string | null;
  readonly senderId: string;
  readonly senderName: string;
  readonly body: string | null;
  readonly reason: string;
  readonly sentAt: string;
  readonly retractedAt: string;
  /** D-152 — the latest review of this entry, or null when none (or it was withdrawn). */
  readonly review: ModerationReviewSummary | null;
}

/** Keyset position: ordered by `retractedAt` descending, then `messageId` ascending. */
export interface ModerationCursor {
  readonly retractedAt: string;
  readonly messageId: string;
}

export interface ModerationLogPage {
  readonly items: readonly ModerationLogEntry[];
  /** The position after the last item when more remain, else null. */
  readonly next: ModerationCursor | null;
}

export interface ModerationLog {
  list(limit: number, after: ModerationCursor | null): Promise<Result<ModerationLogPage, AppError>>;
}

/**
 * The state chat keeps a copy of instead of reading identity's tables (D-129):
 * who a user is, whether they are an admin, who has blocked whom, who is friends with whom (D-159). Every one is
 * a full snapshot (D-130), applied newest-wins.
 */
export type DirectoryEvent =
  ProfileChangedEvent | AdminChangedEvent | BlockChangedEvent | FriendshipChangedEvent;

export interface DirectoryWriter {
  /** `'stale'` when the copy already holds a later snapshot; not an error, not retried. */
  apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>>;
}

/**
 * D-147 — what chat erases when an account is deleted (FR-1.12). Every method
 * is **idempotent**: run against an account already erased it finds nothing and
 * succeeds, which is what makes the consumer safe to redeliver. Soft deletes
 * only (NFR-10) — nothing here removes a row but a reaction, which has no
 * `deleted_at` and is the user's own data.
 */
export interface AccountErasureStore {
  /** Live groups `userId` owns. */
  ownedGroups(userId: string): Promise<Result<string[], AppError>>;
  /** Live members of `conversationId` other than `exceptUserId`, with when each joined. */
  membersSince(conversationId: string, exceptUserId: string): Promise<Result<MemberSince[], AppError>>;
  /** Soft-deletes the group and `userId`'s membership: a group with nobody else in it closes. */
  closeGroup(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>>;
  /** Live **group** conversations `userId` is a member of. */
  liveGroups(userId: string): Promise<Result<string[], AppError>>;
  /** Soft-deletes every remaining live membership (direct conversations, and any group left over). */
  removeMemberships(userId: string, now: Date): Promise<Result<number, AppError>>;
  /**
   * Retracts what `userId` sent that carries a file (`account_deleted`), so
   * nobody is shown a picture whose object the media step is deleting. Their
   * text stays, under the name "Deleted user".
   */
  retractAttachments(userId: string, now: Date): Promise<Result<number, AppError>>;
  /** Removes their reactions and withdraws their poll votes. */
  removeReactions(userId: string): Promise<Result<number, AppError>>;
  /** chat's copy of them becomes "Deleted user" with no picture; blocks involving them end. */
  scrub(userId: string, now: Date): Promise<Result<void, AppError>>;
}

/** D-147 — tells identity this service's part of a deletion is done (or has given up). */
export interface DeletionStepReporter {
  report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>>;
}

/**
 * Release #18 (FR-10.2, FR-10.3, D-143) — Port for generating translations and summaries
 * via the AI Gateway service.
 */
export interface AiTextGenerateOptions {
  readonly systemPrompt?: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

export interface AiTextGenerateResult {
  readonly text: string;
  readonly cached: boolean;
  readonly model: string;
}

export interface AiTextPort {
  generate(
    feature: 'smart_reply' | 'summarize' | 'translate',
    prompt: string,
    callerUserId: string,
    idempotencyKey: string,
    options?: AiTextGenerateOptions,
  ): Promise<Result<AiTextGenerateResult, AppError>>;
}

/**
 * FR-14.3, D-153 — short-lived TURN credentials for one caller, or `null` when
 * this environment has no relay (STUN-only is a valid answer, not an error).
 *
 * The vendor — Cloudflare Realtime, a static coturn, nothing — is the adapter's
 * business; the use case only knows "relay servers, valid for N seconds".
 * **Best-effort**: a failure to mint is an error the use case turns into
 * "STUN only", because a call that cannot relay can still connect directly for
 * most pairs, and one that cannot start at all is worse than one that fails
 * behind a strict NAT.
 */
export interface IceRelayProvider {
  mint(userId: string): Promise<Result<IceRelayCredentials | null, AppError>>;
}

export interface IceRelayCredentials {
  readonly servers: readonly {
    readonly urls: readonly string[];
    readonly username?: string;
    readonly credential?: string;
  }[];
  readonly ttlSec: number;
}

/**
 * D-153 — "this user may signal this peer in this conversation", remembered for
 * ten seconds inside one warm container (`CALL_ROUTE_TTL_MS`), so the ~20 ICE candidates of one call cost
 * the three reads of the `invite` once rather than 20 times (D-145: every read
 * is a Neon wake). In-process on purpose, like the frame counter (D-148): a
 * cold container, or one that never saw the `invite`, simply checks again.
 *
 * Never consulted for an `invite` — ringing someone is always checked fresh,
 * so a block or a removal takes effect on the next call.
 */
export interface CallRouteCache {
  get(conversationId: string, senderId: string): string | undefined;
  set(conversationId: string, senderId: string, peerId: string): void;
}

/**
 * BUG-008 — who answered a call first. A person signed in on two devices rings on both; the
 * first `accept` or `decline` to arrive is the answer, and a second one must lose cleanly
 * rather than reach the caller (two accepts means two answers to one offer, and the device that
 * lost sits in "connecting" until it times out with a connection error).
 *
 * **Atomic across containers**: two answers can land on two Lambda containers within
 * milliseconds, so an in-process map cannot decide this (as `CallRouteCache` can for a block).
 * The deployed adapter is one conditional write; the dev server's is a `Map`.
 *
 * Keyed by conversation and call, so a member of another conversation cannot claim someone
 * else's call by guessing its id. **Idempotent for the winner**: the same connection claiming
 * again (a retransmitted frame) is `won` again. Claims expire; a call id is never reused.
 */
export interface CallAnswerClaims {
  claim(
    conversationId: string,
    callId: string,
    connectionId: string,
  ): Promise<Result<'won' | 'lost', AppError>>;
}

/**
 * FR-5.16, D-178 — a web page, fetched for its card. The implementation is the
 * SSRF-safe fetcher (`adapters/outbound/link-preview/`); this port is what the use
 * case may rely on.
 */
export interface FetchedPage {
  /** At most 512 KB of the page's start, decoded. Untrusted: parse, never render. */
  readonly html: string;
  /** The URL that finally answered, after validated redirects. */
  readonly finalUrl: string;
}

export interface LinkPageFetcher {
  /**
   * `ok(null)` for **every** way a page can fail to be had — an address that is not
   * public (at the first request or at any redirect), too many redirects, DNS,
   * refusal, timeout, a status that is not 2xx, a type that is not HTML. It never
   * says which, so the caller cannot map the network behind the function. An `err`
   * is reserved for a defect in the fetcher itself.
   */
  fetchHtml(url: string): Promise<Result<FetchedPage | null, AppError>>;
}

/** What is cached for one URL: a card's text, or the fact that there is none. */
export type CachedLinkPreview =
  { readonly status: 'ok'; readonly metadata: PageMetadata } | { readonly status: 'none' };

/** Cache of third-party page metadata by URL (hash), with a TTL. Never holds conversation data. */
export interface LinkPreviewCache {
  /** The unexpired answer for `url` at `now`, or `null`. An expired row is `null`. */
  find(url: string, now: Date): Promise<Result<CachedLinkPreview | null, AppError>>;
  /** Replace the answer for `url`; it expires at `expiresAt`. */
  save(url: string, value: CachedLinkPreview, now: Date, expiresAt: Date): Promise<Result<void, AppError>>;
}

/**
 * FR-7.1, D-187 — the editable banned terms, read on the write path of every send, edit and
 * forward (the built-in English floor is `ContentPolicy`, which stays sync and total).
 *
 * `active` is the **enforcement** read: the list as of at most a minute ago (a per-instance cache
 * in front of the repository, dropped on this instance's own writes). It may be stale across
 * instances and **may fail**: the caller treats a failure as "no extra terms" and logs it, so the
 * database being slow or down never blocks sending.
 */
export interface BannedTermSource {
  active(): Promise<Result<readonly MatchableTerm[], AppError>>;
}

/**
 * The admin's side of the banned-term list (`chat.banned_terms`). Soft-deleted rows are invisible
 * to every method. Uniqueness is on the **folded** form among live rows, so `Địt` and `dit` are
 * one term; a clash answers `CONFLICT`. An unknown or already-removed id answers `NOT_FOUND`.
 */
export interface BannedTermRepository {
  /** Every live term, oldest first. Reads the database; never the cache. */
  list(): Promise<Result<BannedTerm[], AppError>>;
  /** `CONFLICT` when a live term has the same folded form. */
  create(term: BannedTerm): Promise<Result<void, AppError>>;
  /** Rename in place, keeping the id. `NOT_FOUND`; `CONFLICT` when another live term has the new folded form. */
  rename(
    id: string,
    next: MatchableTerm,
    updatedBy: string,
    now: Date,
  ): Promise<Result<BannedTerm, AppError>>;
  /** Soft delete. `NOT_FOUND` when there is no live term with that id. */
  remove(id: string, removedBy: string, now: Date): Promise<Result<void, AppError>>;
}

/** What the entrypoints wire: the repository, fronted by the cache that serves `BannedTermSource`. */
export type BannedTermStore = BannedTermRepository & BannedTermSource;
