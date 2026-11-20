import { appError, err, ErrorCode, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import type { BannedTerm, MatchableTerm } from '@chat/domain/banned-term.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { GroupAvatar } from '@chat/domain/group-avatar.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Mention } from '@chat/domain/mention.js';
import type { Message } from '@chat/domain/message.js';
import { isPollClosed, type Poll } from '@chat/domain/poll.js';
import type { PollVoteRowDto } from '@chat/contract/api/poll.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type {
  BannedTermRepository,
  AiTextGenerateOptions,
  AiTextGenerateResult,
  AiTextPort,
  AvatarStorage,
  ConnectionRepository,
  ConversationListEntry,
  ConversationPreferenceRepository,
  ConversationRepository,
  DirectPeer,
  LastMessageSummary,
  MediaUrlSigner,
  MembershipRepository,
  MessageRepository,
  ModerationReview,
  ModerationReviewRepository,
  NamedMembership,
  PollRepository,
  ReactionRepository,
  ReadStateRepository,
  EventPublisher,
  GroupStores,
  TransactionRunner,
} from '@chat/application/ports.js';
import type { ReviewEffect } from '@chat/domain/moderation-review.js';
import type { SystemEvent } from '@chat/domain/system-event.js';
// Additive, release #6: `forbidden` and `Attachment` are new to this file;
// everything above this line predates this ticket and is left exactly as it was.
import { fixedClock, forbidden } from '@ott/kernel';
import type { IsAdmin } from '@ott/platform/http';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Attachment } from '@chat/domain/media.js';

const notFoundResult = <T>(): Result<T, AppError> => err(notFound('conversation'));

/**
 * Hand-written in-memory fake — no mocking library, no I/O.
 *
 * `listForUser` is what the real store answers with a join against
 * `chat.membership`; this fake has no such join, so a test seeds the
 * membership it wants visible with `seedMember` rather than this class
 * inferring it from calls made to a *different* fake (`FakeMembershipRepository`).
 */
export class FakeConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<string, Conversation>();
  private readonly membersByConversation = new Map<string, Set<string>>();
  private readonly summaries = new Map<
    string,
    { lastMessage: LastMessageSummary | null; unreadCount: number }
  >();
  private readonly peers = new Map<string, DirectPeer>();

  constructor(seed: Conversation[] = []) {
    for (const conversation of seed) this.conversations.set(conversation.id, conversation);
  }

  seedMember(conversationId: string, userId: string): void {
    const members = this.membersByConversation.get(conversationId) ?? new Set<string>();
    members.add(userId);
    this.membersByConversation.set(conversationId, members);
  }

  async findById(id: string): Promise<Result<Conversation, AppError>> {
    const conversation = this.conversations.get(id);
    return conversation === undefined ? notFoundResult() : ok(conversation);
  }

  async findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>> {
    const match = [...this.conversations.values()].find((c) => c.directKey === directKey);
    return ok(match ?? null);
  }

  async createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>> {
    const conversation: Conversation = {
      id,
      kind: { value: 'direct' },
      directKey,
      groupName: null,
      avatarUrl: null,
      ownerId: null,
      createdAt: now,
      deletedAt: null,
    };
    this.conversations.set(id, conversation);
    return ok(conversation);
  }

  async createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>> {
    const conversation: Conversation = {
      id,
      kind: { value: 'group' },
      directKey: null,
      groupName: name,
      avatarUrl: null,
      ownerId,
      createdAt: now,
      deletedAt: null,
    };
    this.conversations.set(id, conversation);
    return ok(conversation);
  }

  async renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, groupName: name });
    return ok(undefined);
  }

  async changeGroupAvatar(id: string, avatar: GroupAvatar): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, avatarUrl: avatar.url });
    return ok(undefined);
  }

  async transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, ownerId: newOwnerId });
    return ok(undefined);
  }

  async setPinnedMessage(id: string, messageId: string | null): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, pinnedMessageId: messageId });
    return ok(undefined);
  }

  /**
   * Release #8, T6 — a summary this fake will hand back for `conversationId`.
   *
   * Seeded rather than derived: computing "the newest message above this
   * member's joinedAtSeq" from a *different* fake's messages is the join this
   * class has always refused to invent (see `seedMember`). What the real
   * adapter derives, an integration test proves; what a use case does with it
   * is what these fakes are for.
   */
  seedSummary(conversationId: string, lastMessage: LastMessageSummary | null, unreadCount = 0): void {
    this.summaries.set(conversationId, { lastMessage, unreadCount });
  }

  /**
   * T10 — the peer this fake hands back for a **direct** conversation, per
   * caller. Seeded for the same reason `seedSummary` is: the real answer is a
   * cross-schema join against `identity.profiles`, and a fake that invented one
   * would be asserting the join rather than the use case. An unseeded direct
   * conversation reports no peer, which is what one with no second member
   * looks like.
   */
  seedDirectPeer(conversationId: string, peer: DirectPeer): void {
    this.peers.set(conversationId, peer);
  }

  async listForUser(userId: string): Promise<Result<ConversationListEntry[], AppError>> {
    const ids = [...this.membersByConversation.entries()]
      .filter(([, members]) => members.has(userId))
      .map(([conversationId]) => conversationId);
    const entries = ids
      .map((id) => this.conversations.get(id))
      .filter((c): c is Conversation => c !== undefined)
      // The real query inner-joins and filters `isNull(conversations.deletedAt)`
      // as well as the membership's — a deleted conversation is not listed even
      // for a member who never left.
      .filter((c) => c.deletedAt === null)
      .map((conversation) => ({
        conversation,
        lastMessage: this.summaries.get(conversation.id)?.lastMessage ?? null,
        unreadCount: this.summaries.get(conversation.id)?.unreadCount ?? 0,
        // Only a direct conversation has one — a group is named by `groupName`.
        directPeer: conversation.kind.value === 'direct' ? (this.peers.get(conversation.id) ?? null) : null,
      }));
    // The real statement orders by the last message, newest first, with the
    // conversations that have none last.
    return ok(
      [...entries].sort(
        (a, b) =>
          (b.lastMessage?.createdAt.getTime() ?? -Infinity) -
          (a.lastMessage?.createdAt.getTime() ?? -Infinity),
      ),
    );
  }
}

/** Hand-written in-memory fake modelling the soft-delete-is-immediate contract. */
export class FakeMembershipRepository implements MembershipRepository {
  private readonly memberships = new Map<string, Membership>();
  private readonly names: ReadonlyMap<string, string>;
  private readonly avatars: ReadonlyMap<string, string>;
  /** D-173 — users who turned read receipts off; everybody else shares. */
  private readonly receiptsOff = new Set<string>();

  /**
   * `names` is what `identity.profiles` would answer for a user id (T10). It is
   * a second argument rather than a field on `Membership` for the reason the
   * port gives: a name is presentation and `Membership` is the authorisation
   * input. A user missing from the map reads back as `displayName: null`,
   * which is exactly what the real `leftJoin` does for an id with no profile
   * row — so the default here is the production edge case, not a convenience.
   */
  constructor(
    seed: Membership[] = [],
    names: Readonly<Record<string, string>> = {},
    /** D-122: each user's avatar URL, as `identity.profiles.avatar_url` would hold it. */
    avatars: Readonly<Record<string, string>> = {},
  ) {
    for (const membership of seed) {
      this.memberships.set(this.key(membership.conversationId, membership.userId), membership);
    }
    this.names = new Map(Object.entries(names));
    this.avatars = new Map(Object.entries(avatars));
  }

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  async find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>> {
    // The real adapter's WHERE carries `isNull(members.deletedAt)`, so a
    // removed member reads back as **absent**, never as a row with a
    // `deletedAt` on it. This fake returned the tombstone until the #56 audit,
    // which meant every `isDeleted(membership.value)` branch in the use cases
    // was exercised only here and is unreachable in production. The outcome
    // agreed — both branches answer `forbidden` — so nothing failed, which is
    // exactly why it went unnoticed.
    const found = this.memberships.get(this.key(conversationId, userId));
    return ok(found === undefined || found.deletedAt !== null ? null : found);
  }

  /** D-163 — what the real `remove` reads from `conversations.last_message_seq` in the same statement. */
  head = 0;

  async findIncludingFormer(
    conversationId: string,
    userId: string,
  ): Promise<Result<Membership | null, AppError>> {
    return ok(this.memberships.get(this.key(conversationId, userId)) ?? null);
  }

  async listMembers(conversationId: string): Promise<Result<Membership[], AppError>> {
    // `isNull(members.deletedAt)` in the real query — a removed member is not
    // in the list, and fan-out must not post to them (FR-2.4).
    return ok(
      [...this.memberships.values()].filter(
        (m) => m.conversationId === conversationId && m.deletedAt === null,
      ),
    );
  }

  /** D-173 — `userId` turned "Show read receipts" off. */
  hideReceipts(userId: string): this {
    this.receiptsOff.add(userId);
    return this;
  }

  async listMembersWithNames(conversationId: string): Promise<Result<NamedMembership[], AppError>> {
    // No `deleted_at` filter on either side, matching the real query: this is
    // the list that still has to name a member who left, because the messages
    // they sent stay (T10).
    return ok(
      [...this.memberships.values()]
        .filter((m) => m.conversationId === conversationId)
        .map((membership) => ({
          membership,
          displayName: this.names.get(membership.userId) ?? null,
          avatarUrl: this.avatars.get(membership.userId) ?? null,
          showReadReceipts: !this.receiptsOff.has(membership.userId),
        })),
    );
  }

  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>> {
    // `now` has nowhere to go: `Membership` carries no `createdAt` — kept only
    // to satisfy the port signature the real store also implements.
    void now;
    const key = this.key(conversationId, userId);
    const existing = this.memberships.get(key);
    if (existing === undefined) {
      this.memberships.set(key, {
        conversationId,
        userId,
        role,
        joinedAtSeq,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      });
    } else if (existing.deletedAt !== null) {
      // D-163: a revival keeps the original floor and drops the departure's ceiling.
      this.memberships.set(key, {
        ...existing,
        role,
        lastReadSeq: Math.max(existing.lastReadSeq, this.head),
        lastDeliveredSeq: Math.max(existing.lastDeliveredSeq, this.head),
        deletedAt: null,
        leftAtSeq: null,
        removedBy: null,
      });
    }
    return ok(undefined);
  }

  async remove(
    conversationId: string,
    userId: string,
    now: Date,
    removedBy?: string,
  ): Promise<Result<void, AppError>> {
    const key = this.key(conversationId, userId);
    const existing = this.memberships.get(key);
    if (existing !== undefined && existing.deletedAt === null) {
      this.memberships.set(key, {
        ...existing,
        deletedAt: now,
        leftAtSeq: this.head,
        removedBy: removedBy ?? null,
      });
    }
    return ok(undefined);
  }
}

/** Hand-written in-memory fake modelling the send-is-idempotent, history-is-a-cursor contracts. */
export class FakeMessageRepository implements MessageRepository {
  private readonly messages: Message[] = [];

  constructor(seed: Message[] = []) {
    this.messages.push(...seed);
  }

  private headSeq(conversationId: string): number {
    return this.messages
      .filter((m) => m.conversationId === conversationId)
      .reduce((max, m) => Math.max(max, m.seq), 0);
  }

  async send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
    // Additive, release #6: not on `MessageRepository` (`application/ports.ts`,
    // frozen) — see `send-message.ts`'s `MessageRepositoryWithMedia`. Optional
    // and defaulted so every call site that only ever knew about 6 arguments
    // keeps working.
    attachment: Attachment | null = null,
    // FR-5.7 — the pointer only; the fake does not resolve a preview.
    replyToId: string | null = null,
    // Chat extras: the original's id when forwarding. Same optional-trailing shape as `attachment`.
    forwardedFromId: string | null = null,
    // FR-5.13 — validated by the use case before it gets here, like the real store's.
    mentions: readonly Mention[] = [],
    // FR-5.17 — the validated definition of a poll.
    poll: Poll | null = null,
  ): Promise<Result<Message, AppError>> {
    const existing = this.messages.find(
      (m) => m.conversationId === conversationId && m.clientMsgId === clientMsgId,
    );
    if (existing !== undefined) return ok(existing);

    const message: Message = {
      id: uuidv7(),
      conversationId,
      senderId,
      kind,
      body,
      clientMsgId,
      seq: this.headSeq(conversationId) + 1,
      createdAt: now,
      deletedAt: null,
      attachment,
      forwardedFromId,
      retractedAt: null,
      retractedBy: null,
      retractedReason: null,
      ...(mentions.length === 0 ? {} : { mentions }),
      ...(replyToId === null ? {} : { replyTo: { messageId: replyToId, original: null } }),
      ...(poll === null ? {} : { poll }),
    };
    this.messages.push(message);
    return ok(message);
  }

  /** FR-5.17 — replace a stored message (a poll closed by hand changes its `poll`). */
  replace(message: Message): void {
    const index = this.messages.findIndex((m) => m.id === message.id);
    if (index !== -1) this.messages[index] = message;
  }

  /** D-121. Every message this fake holds, for a test asserting what was written. */
  all(): readonly Message[] {
    return this.messages;
  }

  async appendSystem(
    conversationId: string,
    event: SystemEvent,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const message: Message = {
      id: uuidv7(),
      conversationId,
      senderId: event.actorId,
      kind: { value: 'system' },
      body: '',
      clientMsgId: event.type === 'call_ended' ? event.callId : uuidv7(),
      seq: this.headSeq(conversationId) + 1,
      createdAt: now,
      deletedAt: null,
      system: event,
      retractedAt: null,
      retractedBy: null,
      retractedReason: null,
    };
    this.messages.push(message);
    return ok(message);
  }

  async findByClientMsgId(
    conversationId: string,
    clientMsgId: string,
  ): Promise<Result<Message | null, AppError>> {
    const found = this.messages.find(
      (m) => m.conversationId === conversationId && m.clientMsgId === clientMsgId && m.deletedAt === null,
    );
    return ok(found ?? null);
  }

  async findById(messageId: string): Promise<Result<Message, AppError>> {
    const message = this.messages.find((m) => m.id === messageId);
    return message === undefined ? err(notFound('message')) : ok(message);
  }

  /**
   * Models the real repository's idempotency, which is the part a test can get
   * wrong by accident: a second retraction leaves the first one's `retractedBy`
   * and reason alone rather than overwriting them.
   */
  async retract(
    messageId: string,
    retractedBy: string | null,
    reason: string | null,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const index = this.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return err(notFound('message'));

    const existing = this.messages[index] as Message;
    if (existing.retractedAt !== null) return ok(existing);

    const retracted: Message = {
      ...existing,
      retractedAt: now,
      retractedBy,
      retractedReason: reason,
    };
    this.messages[index] = retracted;
    return ok(retracted);
  }

  /** D-152. Models the real store's WHERE: only a live moderation retraction is cleared. */
  async restore(messageId: string): Promise<Result<Message, AppError>> {
    const index = this.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return err(notFound('message'));

    const existing = this.messages[index] as Message;
    const moderation =
      existing.deletedAt === null &&
      existing.retractedAt !== null &&
      existing.retractedBy === null &&
      existing.retractedReason !== null;
    if (!moderation) return ok(existing);

    const restored: Message = { ...existing, retractedAt: null, retractedBy: null, retractedReason: null };
    this.messages[index] = restored;
    return ok(restored);
  }

  /**
   * FR-5.12. Models the real store's WHERE: a retracted or deleted row is not
   * touched, and the row as it stands is answered instead.
   */
  async edit(
    messageId: string,
    body: string,
    mentions: readonly Mention[],
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const index = this.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return err(notFound('message'));
    const existing = this.messages[index] as Message;
    if (existing.retractedAt !== null || existing.deletedAt !== null) return ok(existing);
    const { mentions: previous, ...rest } = existing;
    void previous; // replaced whole below: an edit that drops the mentions drops them
    const edited: Message = { ...rest, body, editedAt: now, ...(mentions.length === 0 ? {} : { mentions }) };
    this.messages[index] = edited;
    return ok(edited);
  }

  async historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
    ceilingSeq: number | null = null,
  ): Promise<Result<Message[], AppError>> {
    const page = this.messages
      .filter((m) => m.conversationId === conversationId)
      .filter((m) => ceilingSeq === null || m.seq <= ceilingSeq)
      // Strictly greater, exactly as the real adapter's `gt(messages.seq,
      // joinedAtSeq)` — this read `>=` until #56, so every unit test here
      // asserted a cut-off one message wider than production's.
      .filter((m) => m.seq > joinedAtSeq)
      .filter((m) => beforeSeq === null || m.seq < beforeSeq)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
    return ok(page);
  }

  async listInRange(
    conversationId: string,
    fromSeq: number,
    toSeq: number,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>> {
    const list = this.messages
      .filter((m) => m.conversationId === conversationId)
      .filter((m) => m.deletedAt === null && m.retractedAt === null)
      .filter((m) => m.kind.value === 'text' && m.body.trim().length > 0)
      .filter((m) => m.seq > joinedAtSeq)
      .filter((m) => m.seq >= fromSeq && m.seq <= toSeq)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit);
    return ok(list);
  }

  // Additive, R6 T6: the rest of this class predates this ticket and is left
  // exactly as it was.
  async mediaBelongsToConversation(
    conversationId: string,
    key: string,
    joinedAtSeq: number,
    ceilingSeq: number | null = null,
  ): Promise<Result<boolean, AppError>> {
    const found = this.messages.some(
      (m) =>
        m.conversationId === conversationId &&
        (ceilingSeq === null || m.seq <= ceilingSeq) &&
        m.deletedAt === null &&
        (m.attachment?.key === key || m.attachment?.posterKey === key) &&
        m.seq > joinedAtSeq,
    );
    return ok(found);
  }
}

/**
 * Hand-written in-memory fake modelling the one contract that matters:
 * `(messageId, userId)` is the key, so `set` twice for the same pair is an
 * update, never a second row (D-105) — the same thing the real repository's
 * integration test proves against Postgres with one `upsert` statement.
 */
export class FakeReactionRepository implements ReactionRepository {
  /** Keyed on `${messageId}:${userId}` — one entry per person per message. */
  private readonly rows = new Map<string, { code: string }>();

  private key(messageId: string, userId: string): string {
    return `${messageId}:${userId}`;
  }

  async set(messageId: string, userId: string, code: string, now: Date): Promise<Result<void, AppError>> {
    void now; // nowhere to go: this fake keeps no timestamp, same as `MembershipRepository.add` above
    this.rows.set(this.key(messageId, userId), { code });
    return ok(undefined);
  }

  async remove(messageId: string, userId: string): Promise<Result<void, AppError>> {
    this.rows.delete(this.key(messageId, userId));
    return ok(undefined);
  }

  async summarise(
    messageIds: readonly string[],
    callerId: string,
  ): Promise<Result<Map<string, { code: string; count: number; mine: boolean }[]>, AppError>> {
    const result = new Map<string, { code: string; count: number; mine: boolean }[]>();

    for (const messageId of messageIds) {
      const prefix = `${messageId}:`;
      const byCode = new Map<string, { count: number; mine: boolean }>();

      for (const [key, { code }] of this.rows.entries()) {
        if (!key.startsWith(prefix)) continue;
        const userId = key.slice(prefix.length);
        const existing = byCode.get(code) ?? { count: 0, mine: false };
        byCode.set(code, { count: existing.count + 1, mine: existing.mine || userId === callerId });
      }

      if (byCode.size > 0) {
        result.set(
          messageId,
          [...byCode.entries()].map(([code, { count, mine }]) => ({ code, count, mine })),
        );
      }
    }

    return ok(result);
  }
}

/**
 * FR-5.17 — in-memory `PollRepository`. Like the real one it **replaces** a voter's rows with
 * the list it is given, re-checks that the poll is open, and closes idempotently — but it
 * does not enforce single choice either: that is the use case's rule, which is the point
 * of testing it there.
 */
export class FakePollRepository implements PollRepository {
  constructor(private readonly messages: FakeMessageRepository) {}

  /** What a test asserts the store holds for one voter on one poll. */
  votesOf(messageId: string, userId: string): string[] {
    return this.stored.filter((r) => r.messageId === messageId && r.userId === userId).map((r) => r.optionId);
  }

  private readonly stored: { messageId: string; userId: string; optionId: string }[] = [];

  async setVotes(
    messageId: string,
    voterId: string,
    optionIds: readonly string[],
    now: Date,
  ): Promise<Result<void, AppError>> {
    const message = await this.messages.findById(messageId);
    if (!message.ok) return message;
    const poll = message.value.poll;
    if (poll === undefined || poll === null) return err(appError(ErrorCode.Invalid, 'not a poll'));
    if (isPollClosed(poll, now)) return err(appError(ErrorCode.Conflict, 'this poll is closed'));
    for (let i = this.stored.length - 1; i >= 0; i -= 1) {
      const row = this.stored[i];
      if (row !== undefined && row.messageId === messageId && row.userId === voterId)
        this.stored.splice(i, 1);
    }
    for (const optionId of optionIds) this.stored.push({ messageId, userId: voterId, optionId });
    return ok(undefined);
  }

  async votesFor(messageIds: readonly string[]): Promise<Result<Map<string, PollVoteRowDto[]>, AppError>> {
    const result = new Map<string, PollVoteRowDto[]>();
    for (const row of this.stored) {
      if (!messageIds.includes(row.messageId)) continue;
      const list = result.get(row.messageId) ?? [];
      list.push({ userId: row.userId, optionId: row.optionId });
      result.set(row.messageId, list);
    }
    return ok(result);
  }

  async close(messageId: string, now: Date): Promise<Result<void, AppError>> {
    const message = await this.messages.findById(messageId);
    if (!message.ok) return message;
    const poll = message.value.poll;
    if (poll === undefined || poll === null) return ok(undefined);
    this.messages.replace({ ...message.value, poll: { ...poll, closedAt: poll.closedAt ?? now } });
    return ok(undefined);
  }
}

// ---------------------------------------------------------------------------
// Release #6 (R6 T1) — added below. Nothing above this line is touched by
// this ticket; append here, do not reorder or reformat what already exists.
// ---------------------------------------------------------------------------

/**
 * Hand-written in-memory fake for `MediaUrlSigner` (`application/ports.ts`).
 * Only `verify` is exercised by `sendMessage` today — `uploadUrl`/`viewUrl`
 * belong to T2's HTTP handler, not this ticket's use case — but both are
 * implemented so this fake is a complete `MediaUrlSigner` rather than one a
 * future caller discovers is half-real.
 */
export class FakeMediaUrlSigner implements MediaUrlSigner {
  private readonly objects = new Map<string, { contentType: string; sizeBytes: number }>();

  /** Registers `key` as if it were already uploaded to storage with this content type and size. */
  seed(key: string, contentType: string, sizeBytes: number): void {
    this.objects.set(key, { contentType, sizeBytes });
  }

  async uploadUrl(
    callerId: string,
    contentType: string,
    maxBytes: number,
  ): Promise<Result<{ url: string; fields: Record<string, string>; key: string }, AppError>> {
    const key = `uploads/${callerId}/${uuidv7()}`;
    this.objects.set(key, { contentType, sizeBytes: 0 });
    void maxBytes; // the real adapter turns this into a presign condition; this fake has no upload to condition.
    return ok({ url: 'https://fake-upload.example/post', fields: {}, key });
  }

  async viewUrl(key: string): Promise<Result<string, AppError>> {
    if (!this.objects.has(key)) return err(notFound('object'));
    return ok(`https://fake-view.example/${key}`);
  }

  /**
   * FR-5.9, D-53: refuses a key outside `uploads/<callerId>/` before even
   * checking whether the object exists — mirrors the real adapter checking
   * the caller's own prefix ahead of a `HeadObject`.
   */
  async verify(
    callerId: string,
    key: string,
  ): Promise<Result<{ contentType: string; sizeBytes: number }, AppError>> {
    if (!key.startsWith(`uploads/${callerId}/`)) {
      return err(forbidden('key does not belong to the caller'));
    }
    const object = this.objects.get(key);
    if (object === undefined) return err(notFound('object'));
    return ok(object);
  }
}

/**
 * Hand-written in-memory fake modelling the real repository's one hard
 * contract: **monotonic**. `Math.max` here is the fake's equivalent of the
 * real adapter's `greatest()` in SQL — same guarantee, in-memory.
 */
export class FakeReadStateRepository implements ReadStateRepository {
  readonly readMarks = new Map<string, number>();
  readonly deliveredMarks = new Map<string, number>();

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  async markRead(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>> {
    const key = this.key(conversationId, userId);
    const current = this.readMarks.get(key) ?? 0;
    this.readMarks.set(key, Math.max(current, seq));
    // D-165: read implies delivered, in the same step, as the real statement does.
    this.deliveredMarks.set(key, Math.max(this.deliveredMarks.get(key) ?? 0, seq));
    return ok({ advanced: seq > current });
  }

  async markDelivered(
    conversationId: string,
    userId: string,
    seq: number,
  ): Promise<Result<{ readonly advanced: boolean }, AppError>> {
    const key = this.key(conversationId, userId);
    const current = this.deliveredMarks.get(key) ?? 0;
    this.deliveredMarks.set(key, Math.max(current, seq));
    return ok({ advanced: seq > current });
  }
}

/**
 * Hand-written in-memory fake for `record-heartbeat`/`read-presence` tests
 * (release #7, T5). `register` is idempotent-on-heartbeat-shape only in the
 * sense every real adapter is: a second `register` for the same
 * `connectionId` just overwrites, same as `PutCommand` would.
 */
export class FakeConnectionRepository implements ConnectionRepository {
  // Observability a test asserts on. These replace a second, near-identical
  // FakeConnectionRepository that lived in `ws/handlers.test.ts` because that
  // ticket's file scope did not include this file — a scope that expired
  // several releases ago, leaving two fakes for one port and two chances for
  // them to disagree, which is the exact failure the #56 audit was about.
  readonly registered: { userId: string; connectionId: string; at: Date }[] = [];
  readonly forgotten: string[] = [];
  readonly heartbeats: { connectionId: string; at: Date }[] = [];
  /** Set by a test that wants to model the store itself failing. */
  registerResult: Result<void, AppError> = ok(undefined);

  /** Set by `tryRecordTyping`; a test reads it to prove the rate limit fired. */
  readonly typingAttempts: string[] = [];
  private readonly lastTypingAt = new Map<string, number>();

  async ownerOf(connectionId: string): Promise<Result<string | null, AppError>> {
    return ok(this.connections.get(connectionId)?.userId ?? null);
  }

  /** Derived from what `register` actually recorded, never seeded separately. */
  async listConnectionIdsFor(userIds: readonly string[]): Promise<Result<string[], AppError>> {
    const wanted = new Set(userIds);
    return ok(
      [...this.connections.entries()]
        .filter(([, c]) => wanted.has(c.userId))
        .map(([connectionId]) => connectionId),
    );
  }

  /**
   * Models the adapter's conditional update: one call inside the window
   * answers `false` and leaves the mark where it was, so a caller cannot
   * "reset" the limit by trying harder.
   */
  async tryRecordTyping(
    connectionId: string,
    now: Date,
    minIntervalMs: number,
  ): Promise<Result<boolean, AppError>> {
    this.typingAttempts.push(connectionId);
    const last = this.lastTypingAt.get(connectionId);
    if (last !== undefined && now.getTime() - last < minIntervalMs) return ok(false);
    this.lastTypingAt.set(connectionId, now.getTime());
    return ok(true);
  }

  private readonly connections = new Map<
    string,
    { userId: string; connectedAt: Date; lastHeartbeat: Date }
  >();

  async register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>> {
    if (!this.registerResult.ok) return this.registerResult;
    this.connections.set(connectionId, { userId, connectedAt: now, lastHeartbeat: now });
    this.registered.push({ userId, connectionId, at: now });
    return ok(undefined);
  }

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    this.connections.delete(connectionId);
    this.forgotten.push(connectionId);
    return ok(undefined);
  }

  async recordHeartbeat(connectionId: string, now: Date): Promise<Result<void, AppError>> {
    this.heartbeats.push({ connectionId, at: now });
    const existing = this.connections.get(connectionId);
    if (existing === undefined) return ok(undefined); // idempotent: already gone is not an error
    this.connections.set(connectionId, { ...existing, lastHeartbeat: now });
    return ok(undefined);
  }

  async listOnlineUserIds(since: Date): Promise<Result<string[], AppError>> {
    if (this.listOnlineResult !== undefined) return this.listOnlineResult;
    this.onlineScans += 1;
    return ok([
      ...new Set(
        [...this.connections.values()]
          .filter((connection) => connection.lastHeartbeat.getTime() >= since.getTime())
          .map((connection) => connection.userId),
      ),
    ]);
  }

  /** Counts how many times everyone-at-once was read — the cache tests assert on it. */
  onlineScans = 0;
  /** Set by a test that wants the store failing. */
  listOnlineResult: Result<string[], AppError> | undefined;

  async listLiveConnectionIds(userId: string, since: Date): Promise<Result<string[], AppError>> {
    return ok(
      [...this.connections.entries()]
        .filter(([, c]) => c.userId === userId && c.lastHeartbeat.getTime() >= since.getTime())
        .map(([connectionId]) => connectionId),
    );
  }

  /** Test seam: a connection whose heartbeat is `at`, as if it had been beating since. */
  seedConnection(userId: string, connectionId: string, lastHeartbeat: Date): void {
    this.connections.set(connectionId, { userId, connectedAt: lastHeartbeat, lastHeartbeat });
  }

  async lastHeartbeatFor(userId: string): Promise<Result<Date | null, AppError>> {
    const heartbeats = [...this.connections.values()]
      .filter((connection) => connection.userId === userId)
      .map((connection) => connection.lastHeartbeat.getTime());
    return ok(heartbeats.length === 0 ? null : new Date(Math.max(...heartbeats)));
  }
}

/** An in-memory `AvatarStorage`: `objects` is what S3 holds, `presigned` what was signed. */
export class FakeAvatarStorage implements AvatarStorage {
  readonly objects = new Map<string, { contentType: string; sizeBytes: number }>();
  readonly presigned: { key: string; contentType: string; maxBytes: number; expiresSeconds: number }[] = [];
  headCalls = 0;

  async presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<{ url: string; fields: Record<string, string> }, AppError>> {
    this.presigned.push({ key, contentType, maxBytes, expiresSeconds });
    return ok({ url: 'https://s3.test/ott-media', fields: { key, 'Content-Type': contentType } });
  }

  async head(key: string): Promise<Result<{ contentType: string; sizeBytes: number } | null, AppError>> {
    this.headCalls += 1;
    return ok(this.objects.get(key) ?? null);
  }

  publicUrl(key: string): string {
    return `https://cdn.test/${key}`;
  }
}

/**
 * D-121 — `TransactionRunner` over the in-memory fakes. There is no rollback
 * to model in memory, so it records the outcome instead: a test asserts a
 * failed change was *reported* as a rollback, and the integration test for
 * `transaction-runner.ts` is what proves Postgres actually undoes it.
 */
export class FakeTransactionRunner implements TransactionRunner {
  committed = 0;
  rolledBack = 0;

  constructor(readonly stores: GroupStores) {}

  async run<T>(work: (stores: GroupStores) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>> {
    const result = await work(this.stores);
    if (result.ok) this.committed += 1;
    else this.rolledBack += 1;
    return result;
  }
}

/** Every event published, in order. */
export class RecordingEventPublisher implements EventPublisher {
  readonly published: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.published.push(event);
    return ok(undefined);
  }
}

/**
 * D-121 — what a group admin use case takes, over the fakes: the stores (for
 * a test to seed and inspect), a `FakeTransactionRunner` over those same
 * stores, a recording publisher and a fixed clock.
 */
export const groupChangePorts = (
  stores: {
    conversations?: FakeConversationRepository;
    memberships?: FakeMembershipRepository;
    messages?: FakeMessageRepository;
  },
  now: Date = new Date('2026-01-01T00:00:00Z'),
) => {
  const conversations = stores.conversations ?? new FakeConversationRepository();
  const memberships = stores.memberships ?? new FakeMembershipRepository();
  const messages = stores.messages ?? new FakeMessageRepository();
  return {
    conversations,
    memberships,
    messages,
    events: new RecordingEventPublisher(),
    transaction: new FakeTransactionRunner({ conversations, memberships, messages }),
    clock: fixedClock(now),
  };
};

/** The system messages a fake message store holds, oldest first. */
export const systemMessages = (messages: FakeMessageRepository): readonly Message[] =>
  messages.all().filter((m) => m.kind.value === 'system');

/**
 * D-121 — test `ChatDeps` get a `FakeTransactionRunner` over **their own**
 * stores, so a group admin route writes through the same fakes the test
 * reads. An explicit `transaction` in `deps` wins.
 */
export const withTransaction = <D extends GroupStores>(
  deps: D,
): D & { transaction: TransactionRunner; isAdmin: IsAdmin } => ({
  transaction: new FakeTransactionRunner(deps),
  // D-125 — nobody is an admin unless a test says so (`isAdmin` in `deps` wins).
  isAdmin: () => Promise.resolve(ok(false)),
  ...deps,
});

export class FakeAiTextPort implements AiTextPort {
  readonly calls: {
    feature: 'smart_reply' | 'summarize' | 'translate';
    prompt: string;
    callerUserId: string;
    idempotencyKey: string;
    options?: AiTextGenerateOptions | undefined;
  }[] = [];
  private result: AiTextGenerateResult = {
    text: 'mock ai generated text',
    cached: false,
    model: 'gpt-4o-mini',
  };
  private error: AppError | null = null;

  setResult(result: Partial<AiTextGenerateResult> & { text: string }): void {
    this.result = {
      text: result.text,
      cached: result.cached ?? false,
      model: result.model ?? 'gpt-4o-mini',
    };
    this.error = null;
  }

  setError(error: AppError): void {
    this.error = error;
  }

  async generate(
    feature: 'smart_reply' | 'summarize' | 'translate',
    prompt: string,
    callerUserId: string,
    idempotencyKey: string,
    options?: AiTextGenerateOptions,
  ): Promise<Result<AiTextGenerateResult, AppError>> {
    this.calls.push({ feature, prompt, callerUserId, idempotencyKey, options });
    if (this.error !== null) {
      return err(this.error);
    }
    return ok(this.result);
  }
}

/**
 * Chat extras — the caller's own pin and mute, in memory. Models the two
 * contracts the use case leans on: a date **sets only where none is set**
 * (repeating a request keeps the first timestamp), and `null` clears.
 */
interface FakePreferences {
  pinnedAt: Date | null;
  mutedAt: Date | null;
  archivedAt: Date | null;
  markedUnreadAt: Date | null;
}

export class FakeConversationPreferenceRepository implements ConversationPreferenceRepository {
  private readonly rows = new Map<string, FakePreferences>();

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  get(conversationId: string, userId: string): FakePreferences {
    return (
      this.rows.get(this.key(conversationId, userId)) ?? {
        pinnedAt: null,
        mutedAt: null,
        archivedAt: null,
        markedUnreadAt: null,
      }
    );
  }

  async set(
    conversationId: string,
    userId: string,
    change: {
      readonly pinnedAt?: Date | null;
      readonly mutedAt?: Date | null;
      readonly archivedAt?: Date | null;
      readonly markedUnreadAt?: Date | null;
    },
  ): Promise<Result<void, AppError>> {
    const current = this.get(conversationId, userId);
    const next = (now: Date | null | undefined, was: Date | null): Date | null =>
      now === undefined ? was : now === null ? null : (was ?? now);
    this.rows.set(this.key(conversationId, userId), {
      pinnedAt: next(change.pinnedAt, current.pinnedAt),
      mutedAt: next(change.mutedAt, current.mutedAt),
      archivedAt: next(change.archivedAt, current.archivedAt),
      markedUnreadAt: next(change.markedUnreadAt, current.markedUnreadAt),
    });
    return ok(undefined);
  }

  /** BUG-010 — the conversations each user deleted from their list. */
  readonly hidden = new Map<string, { hiddenAt: Date }>();

  async hide(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    this.hidden.set(this.key(conversationId, userId), { hiddenAt: now });
    const current = this.get(conversationId, userId);
    this.rows.set(this.key(conversationId, userId), {
      ...current,
      pinnedAt: null,
      archivedAt: null,
      markedUnreadAt: null,
    });
    return ok(undefined);
  }

  async unhide(conversationId: string, userId: string): Promise<Result<void, AppError>> {
    this.hidden.delete(this.key(conversationId, userId));
    return ok(undefined);
  }

  async countPinned(userId: string, exceptConversationId: string): Promise<Result<number, AppError>> {
    const count = [...this.rows.entries()].filter(
      ([key, row]) =>
        key.endsWith(`:${userId}`) && !key.startsWith(`${exceptConversationId}:`) && row.pinnedAt !== null,
    ).length;
    return ok(count);
  }
}

/**
 * D-152. Appends reviews and carries out the effect on the message fake it was
 * given, in the same call — what the real repository does in one transaction.
 * `failNext` makes the next `record` fail without touching either.
 */
export class FakeModerationReviewRepository implements ModerationReviewRepository {
  readonly rows: ModerationReview[] = [];
  readonly effects: ReviewEffect[] = [];
  failNext: AppError | null = null;

  constructor(private readonly messages: FakeMessageRepository) {}

  latest(messageId: string): Promise<Result<ModerationReview | null, AppError>> {
    const mine = this.rows.filter((row) => row.messageId === messageId);
    return Promise.resolve(ok(mine[mine.length - 1] ?? null));
  }

  async record(review: ModerationReview, effect: ReviewEffect, now: Date): Promise<Result<void, AppError>> {
    if (this.failNext !== null) {
      const error = this.failNext;
      this.failNext = null;
      return err(error);
    }
    if (effect === 'restore') await this.messages.restore(review.messageId);
    if (effect === 'retract')
      await this.messages.retract(review.messageId, null, review.retractedReason, now);
    this.effects.push(effect);
    this.rows.push(review);
    return ok(undefined);
  }
}

/**
 * D-187 — `BannedTermRepository` in memory, with the contract the port documents: a duplicate
 * folded form among live rows is `CONFLICT`, an unknown or removed id is `NOT_FOUND`.
 * `failList` makes `list` fail once (the fail-open tests).
 */
export class FakeBannedTermRepository implements BannedTermRepository {
  readonly rows: (BannedTerm & { deletedAt: Date | null })[] = [];
  failList: AppError | null = null;
  listCalls = 0;

  constructor(seed: readonly MatchableTerm[] = []) {
    for (const term of seed) {
      const at = new Date('2026-01-01T00:00:00Z');
      this.rows.push({
        id: uuidv7(),
        ...term,
        createdBy: null,
        createdAt: at,
        updatedBy: null,
        updatedAt: at,
        deletedAt: null,
      });
    }
  }

  private live() {
    return this.rows.filter((row) => row.deletedAt === null);
  }

  list(): Promise<Result<BannedTerm[], AppError>> {
    this.listCalls += 1;
    if (this.failList !== null) {
      const error = this.failList;
      this.failList = null;
      return Promise.resolve(err(error));
    }
    return Promise.resolve(ok(this.live().map((row) => ({ ...row }))));
  }

  create(term: BannedTerm): Promise<Result<void, AppError>> {
    if (this.live().some((row) => row.normalized === term.normalized)) {
      return Promise.resolve(err(appError(ErrorCode.Conflict, `"${term.term}" is already on the list`)));
    }
    this.rows.push({ ...term, deletedAt: null });
    return Promise.resolve(ok(undefined));
  }

  rename(
    id: string,
    next: MatchableTerm,
    updatedBy: string,
    now: Date,
  ): Promise<Result<BannedTerm, AppError>> {
    const row = this.live().find((r) => r.id === id);
    if (row === undefined) return Promise.resolve(err(notFound('banned term')));
    if (this.live().some((r) => r.id !== id && r.normalized === next.normalized)) {
      return Promise.resolve(err(appError(ErrorCode.Conflict, `"${next.term}" is already on the list`)));
    }
    Object.assign(row, { term: next.term, normalized: next.normalized, updatedBy, updatedAt: now });
    return Promise.resolve(ok({ ...row }));
  }

  remove(id: string, _removedBy: string, now: Date): Promise<Result<void, AppError>> {
    const row = this.live().find((r) => r.id === id);
    if (row === undefined) return Promise.resolve(err(notFound('banned term')));
    row.deletedAt = now;
    return Promise.resolve(ok(undefined));
  }
}
